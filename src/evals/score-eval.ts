import { MAX_POSTING_AGE_DAYS } from "@config/filters";
import type { PricedModelId } from "@config/pricing";
import { PREFILTER, VERDICT_THRESHOLDS } from "@config/scoring";
import type { Db } from "@/db/client";
import { loadPrefilterPositions } from "@/db/queries/evals";
import { closestProfileItems, loadJobForScoring } from "@/db/queries/scoring";
import { mapWithConcurrency } from "@/lib/concurrency";
import { describeError } from "@/llm/errors";
import type { LlmClient } from "@/llm/client";
import { checkRunBudget, createSpendGuard, estimateScoreCallUsd, type BudgetBlock } from "@/pipeline/budget";
import { JOB_SCORE_PROMPT_VERSION, JOB_SCORE_SYSTEM } from "@/prompts/job-score.v1";
import { judgeJob, VERDICTS } from "@/pipeline/score";
import { factsFor, loadScoringContext } from "@/pipeline/score-run";
import { accuracy, confusionMatrix, offByTwo, perClass, prefilterRecall, spearman, thresholdSweep, VERDICT_ORDER } from "./metrics";
import type { ScoreEvalResult, ScoreEvalRow } from "./results";
import { descriptionHash, type ScoreLabel } from "./score-dataset";

/*
 * pnpm eval:score: run the current scoring prompt on every labeled job and compare its
 * verdicts and scores with the candidate's labels. Nothing is saved to the app: the
 * scores live only in the results file, and the calls are logged with an "eval:" run tag.
 */

export interface ScoreEvalOptions {
  labels: readonly ScoreLabel[];
  pricedAs: PricedModelId;
  modelOverride?: string;
  maxCostUsd?: number;
  concurrency?: number;
  dryRun?: boolean;
  runTag: string;
  onPlan?: (plan: { jobs: number; missing: number[]; estimateUsd: number; blocked: BudgetBlock | null }) => void;
  onRow?: (row: ScoreEvalRow) => void;
  onError?: (label: ScoreLabel, error: unknown) => void;
}

export interface ScoreEvalRun {
  rows: ScoreEvalRow[];
  errors: { jobId: number; error: string }[];
  /** Labeled jobs no longer in the database. */
  missing: number[];
  estimateUsd: number;
  blocked: BudgetBlock | null;
  skippedByBudget: number;
}

export async function runScoreEval(deps: { db: Db; llm: LlmClient }, options: ScoreEvalOptions): Promise<ScoreEvalRun> {
  const context = await loadScoringContext(deps.db);
  const positions = await loadPrefilterPositions(deps.db, MAX_POSTING_AGE_DAYS);
  const loaded = await Promise.all(options.labels.map(async (label) => ({ label, job: await loadJobForScoring(deps.db, label.jobId) })));
  const missing = loaded.filter((entry) => entry.job === null).map((entry) => entry.label.jobId);
  const items = loaded.flatMap((entry) => (entry.job ? [{ label: entry.label, job: entry.job }] : []));

  const prefixChars = JOB_SCORE_SYSTEM.length + context.profileContent.length;
  const estimates = items.map((item, index) =>
    estimateScoreCallUsd(options.pricedAs, { prefixChars, descriptionChars: item.job.description.length, cachedPrefix: index > 0 }),
  );
  const estimateUsd = estimates.reduce((sum, value) => sum + value, 0);
  const blocked = checkRunBudget(estimateUsd, options.maxCostUsd);
  const run: ScoreEvalRun = { rows: [], errors: [], missing, estimateUsd, blocked, skippedByBudget: 0 };
  options.onPlan?.({ jobs: items.length, missing, estimateUsd, blocked });
  if (options.dryRun || blocked || items.length === 0) return run;

  const guard = createSpendGuard(options.maxCostUsd);
  const evaluate = async (item: (typeof items)[number], index: number) => {
    const estimate = estimates[index] ?? 0;
    if (!guard.tryStart(estimate)) {
      run.skippedByBudget += 1;
      return;
    }
    const { label, job } = item;
    try {
      const closest = await closestProfileItems(deps.db, job.id, PREFILTER.closestItems);
      const result = await judgeJob(
        {
          profileContent: context.profileContent,
          knownItemIds: context.knownItemIds,
          job: job.normalized,
          description: job.description,
          facts: factsFor(job),
          closestItemIds: closest.map((closestItem) => closestItem.id),
        },
        deps.llm,
        { runTag: options.runTag, jobId: job.id, modelOverride: options.modelOverride },
      );
      guard.finish(estimate, result.costUsd);
      const position = positions.get(job.id) ?? null;
      const row: ScoreEvalRow = {
        jobId: job.id,
        title: job.normalized.title,
        company: job.normalized.company,
        label: label.label,
        stratum: label.stratum,
        score: result.score,
        verdict: result.verdict,
        levels: { skills: result.dimensions.skills.level, scope: result.dimensions.scope.level, ai: result.dimensions.ai.level },
        capped: result.capped,
        model: result.model,
        costUsd: result.costUsd,
        latencyMs: result.latencyMs,
        prefilterPosition: position?.position ?? null,
        prefilterRank: position?.rank ?? null,
        changedSinceLabel: descriptionHash(job.description) !== label.descriptionSha256,
      };
      run.rows.push(row);
      options.onRow?.(row);
    } catch (error) {
      guard.finish(estimate, estimate);
      run.errors.push({ jobId: job.id, error: describeError(error) });
      options.onError?.(label, error);
    }
  };

  // As in pnpm score: the first call writes the cached prefix, the rest read it.
  const [first, ...rest] = items;
  if (first) await evaluate(first, 0);
  await mapWithConcurrency(rest, options.concurrency ?? 3, (item, index) => evaluate(item, index + 1));
  run.rows.sort((a, b) => a.jobId - b.jobId);
  return run;
}

const mean = (values: readonly number[]) => (values.length > 0 ? values.reduce((sum, value) => sum + value, 0) / values.length : null);

/** The metrics of one run. Pure: a results file can be recomputed from its rows. */
export function buildScoreEvalResult(input: {
  rows: readonly ScoreEvalRow[];
  errors: readonly { jobId: number; error: string }[];
  labeled: number;
  createdAt: string;
  requestedModel: string;
}): ScoreEvalResult {
  const { rows } = input;
  const pairs = rows.map((row) => ({ label: row.label, predicted: row.verdict }));
  const ranked = rows.filter((row) => row.prefilterRank !== null);
  return {
    kind: "score",
    createdAt: input.createdAt,
    promptVersion: JOB_SCORE_PROMPT_VERSION,
    requestedModel: input.requestedModel,
    models: [...new Set(rows.map((row) => row.model))].sort(),
    thresholds: { strong: VERDICT_THRESHOLDS.strong, possible: VERDICT_THRESHOLDS.possible },
    labeled: input.labeled,
    evaluated: rows.length,
    metrics: {
      accuracy: accuracy(pairs),
      spearman: spearman(
        rows.map((row) => row.score),
        rows.map((row) => VERDICT_ORDER[row.label]),
      ),
      offByTwo: offByTwo(pairs),
      confusion: confusionMatrix(pairs),
      perClass: perClass(pairs),
      thresholdSweep: thresholdSweep(rows, VERDICT_THRESHOLDS),
      prefilter: {
        ...prefilterRecall(
          rows.map((row) => ({ label: row.label, position: row.prefilterPosition })),
          PREFILTER.topN,
        ),
        spearman: spearman(
          ranked.map((row) => row.prefilterRank!),
          ranked.map((row) => VERDICT_ORDER[row.label]),
        ),
      },
    },
    cost: {
      totalUsd: rows.reduce((sum, row) => sum + row.costUsd, 0),
      avgUsd: mean(rows.map((row) => row.costUsd)),
      avgLatencyMs: mean(rows.map((row) => row.latencyMs)),
    },
    rows: [...rows],
    errors: [...input.errors],
  };
}

const pct = (value: number | null) => (value === null ? "—" : `${Math.round(value * 100)}%`);
const num = (value: number | null, digits = 2) => (value === null ? "—" : value.toFixed(digits));

/** The console report of a run. */
export function formatScoreEvalReport(result: ScoreEvalResult): string {
  const m = result.metrics;
  const width = 10;
  const matrix = [
    `${"label \\ app".padEnd(14)}${VERDICTS.map((v) => v.padStart(width)).join("")}`,
    ...VERDICTS.map((label) => `${label.padEnd(14)}${VERDICTS.map((p) => String(m.confusion[label][p]).padStart(width)).join("")}`),
  ];
  const sweep = m.thresholdSweep;
  const lines = [
    `Scoring eval · ${result.promptVersion} · ${result.models.join(", ") || result.requestedModel} · ${result.evaluated} of ${result.labeled} labeled jobs`,
    "",
    `Accuracy (verdict = your label):  ${pct(m.accuracy)}`,
    `Spearman (score vs label):        ${num(m.spearman)}`,
    `Strong/weak mix-ups:              ${m.offByTwo}`,
    "",
    ...matrix,
    "",
    ...VERDICTS.map((v) => `${v.padEnd(9)} precision ${pct(m.perClass[v].precision).padStart(4)} · recall ${pct(m.perClass[v].recall).padStart(4)} · ${m.perClass[v].support} labeled`),
    "",
    `Thresholds now: strong ≥ ${sweep.current.strong}, possible ≥ ${sweep.current.possible} → ${pct(sweep.current.accuracy)}`,
    sweep.best.strong === sweep.current.strong && sweep.best.possible === sweep.current.possible
      ? "No other thresholds fit these labels better."
      : `Best fit on these labels: strong ≥ ${sweep.best.strong}, possible ≥ ${sweep.best.possible} → ${pct(sweep.best.accuracy)} (in-sample: confirm on more labels before changing config/scoring.ts)`,
    "",
    `Prefilter: ${m.prefilter.inTopN} of ${m.prefilter.positives} jobs you labeled strong or possible are in its top ${m.prefilter.topN} (recall ${pct(m.prefilter.recall)}); Spearman rank vs label ${num(m.prefilter.spearman)}`,
    `Cost: $${result.cost.totalUsd.toFixed(4)} total, $${num(result.cost.avgUsd, 4)} per job, ${result.cost.avgLatencyMs === null ? "—" : `${(result.cost.avgLatencyMs / 1000).toFixed(1)} s`} average latency`,
  ];
  const changed = result.rows.filter((row) => row.changedSinceLabel).length;
  if (changed > 0) lines.push(`! ${changed} posting(s) changed after they were labeled; check those labels.`);
  if (result.errors.length > 0) lines.push(`! ${result.errors.length} job(s) failed: ${result.errors.map((error) => `${error.jobId} (${error.error})`).join("; ")}`);
  return lines.join("\n");
}
