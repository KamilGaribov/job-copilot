/**
 * Run the current scoring prompt on the labeled jobs and compare with your labels (Milestone 7).
 *   pnpm eval:score                          all labeled jobs, results saved to evals/results/
 *   pnpm eval:score --dry-run                show the plan and the estimated cost, call nothing
 *   pnpm eval:score --model claude-sonnet-5-5   compare another model on the same labels
 *   pnpm eval:score --limit 5                a quick, cheap smoke run
 *   pnpm eval:score --max-cost 2             allow a run estimated above the $1 spend guard
 *   pnpm eval:score --dataset path --out dir   other files (for trials)
 *
 * The app's scores are not changed. About $0.02 per job with Opus.
 */
import { parseArgs } from "node:util";
import { RUN_BUDGET_USD } from "@config/budget";
import { EVAL_PATHS } from "@config/evals";
import { resolveTaskModel } from "@config/models";
import { closeDb, getDb } from "@/db/client";
import { getEnv } from "@/env";
import { buildScoreEvalResult, formatScoreEvalReport, runScoreEval } from "@/evals/score-eval";
import { readScoreDataset } from "@/evals/score-dataset";
import { writeResult } from "@/evals/results";
import { describeError, getLlm } from "@/llm";

const { values } = parseArgs({
  options: {
    model: { type: "string" },
    limit: { type: "string" },
    concurrency: { type: "string", default: "3" },
    "dry-run": { type: "boolean", default: false },
    "max-cost": { type: "string" },
    dataset: { type: "string", default: EVAL_PATHS.scoreDataset },
    out: { type: "string", default: EVAL_PATHS.results },
  },
});

function positive(value: string | undefined, name: string): number | undefined {
  if (value === undefined) return undefined;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    console.error(`--${name} must be a positive number.`);
    process.exit(1);
  }
  return parsed;
}

const usd = (value: number) => `$${value.toFixed(value < 1 ? 4 : 2)}`;

const dataset = await readScoreDataset(values.dataset);
if (dataset.errors.length > 0) console.log(`! ${dataset.errors.length} invalid line(s) in ${values.dataset} are ignored.`);
if (dataset.labels.length === 0) {
  console.log(`No labels in ${values.dataset} yet. Run pnpm eval:label first.`);
  process.exit(0);
}

const db = getDb();
try {
  const limit = positive(values.limit, "limit");
  const labels = limit === undefined ? dataset.labels : dataset.labels.slice(0, Math.floor(limit));
  const model = resolveTaskModel("job_score", getEnv(), values.model).model;
  const limitUsd = positive(values["max-cost"], "max-cost") ?? RUN_BUDGET_USD;
  const createdAt = new Date().toISOString();
  let done = 0;

  const run = await runScoreEval(
    { db, llm: getLlm() },
    {
      labels,
      pricedAs: model,
      modelOverride: values.model,
      maxCostUsd: limitUsd,
      concurrency: positive(values.concurrency, "concurrency") ?? 3,
      dryRun: values["dry-run"],
      runTag: `eval:score:${createdAt}`,
      onPlan: ({ jobs, missing, estimateUsd }) => {
        console.log(`Labeled jobs: ${dataset.labels.length}. This run: ${jobs} on ${model}, estimated ${usd(estimateUsd)} (limit ${usd(limitUsd)}).`);
        if (missing.length > 0) console.log(`! Not in the database any more, skipped: ${missing.join(", ")}`);
      },
      onRow: (row) => {
        done += 1;
        const mark = row.verdict === row.label ? "✓" : "✗";
        console.log(`[${done}/${labels.length}] ${mark} you: ${row.label.padEnd(8)} app: ${String(row.score).padStart(3)} ${row.verdict.padEnd(8)} ${row.title}${row.company ? ` — ${row.company}` : ""}`);
      },
      onError: (label, error) => {
        done += 1;
        console.log(`[${done}/${labels.length}] ! job ${label.jobId}: ${describeError(error)}`);
      },
    },
  );

  if (values["dry-run"]) {
    console.log("Dry run: nothing was called or written.");
  } else if (run.blocked) {
    console.log(
      `Stopped before any LLM call: estimated ${usd(run.blocked.estimateUsd)}, above the ${usd(run.blocked.limitUsd)} limit. ` +
        `Use --limit, or allow it with --max-cost ${Math.ceil(run.blocked.estimateUsd)}.`,
    );
    process.exitCode = 1;
  } else if (run.rows.length === 0) {
    console.log("No job was scored, so there is nothing to report.");
    process.exitCode = 1;
  } else {
    const result = buildScoreEvalResult({ rows: run.rows, errors: run.errors, labeled: dataset.labels.length, createdAt, requestedModel: model });
    console.log(`\n${formatScoreEvalReport(result)}`);
    if (run.skippedByBudget > 0) console.log(`! ${run.skippedByBudget} job(s) not run: the spend limit was reached.`);
    console.log(`\nSaved ${await writeResult(values.out, result)}`);
  }
} catch (error) {
  console.error(error instanceof Error ? `${error.name}: ${error.message}` : error);
  process.exitCode = 1;
} finally {
  await closeDb();
}
