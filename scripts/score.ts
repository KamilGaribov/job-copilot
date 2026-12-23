/**
 * Score the best-ranked jobs with the LLM (Milestone 5).
 *   pnpm score                   score the top 40 unscored jobs by prefilter rank
 *   pnpm score --dry-run         list them with the estimated cost, call nothing
 *   pnpm score --limit 10        score at most 10
 *   pnpm score --job 123         score one job (repeat --job for more), even if scored before
 *   pnpm score --rescore         also re-score jobs that already have a score (after a CV or prompt change)
 *   pnpm score --recompute       re-add stored scores with the current config/scoring.ts, no LLM call
 *   pnpm score --model claude-sonnet-5-5   use another model for this run (for comparisons)
 *
 * Run `pnpm process` first: it embeds new jobs and refreshes the similarity ranking.
 */
import { parseArgs } from "node:util";
import { resolveTaskModel } from "@config/models";
import { estimateLlmCostUsd } from "@config/pricing";
import { PREFILTER } from "@config/scoring";
import { closeDb, getDb } from "@/db/client";
import { getEnv } from "@/env";
import { describeError, getLlm } from "@/llm";
import { JOB_SCORE_SYSTEM } from "@/prompts/job-score.v1";
import { loadScoringContext, recomputeScores, scoreJobs } from "@/pipeline/score-run";

const { values } = parseArgs({
  options: {
    limit: { type: "string" },
    concurrency: { type: "string", default: "3" },
    "dry-run": { type: "boolean", default: false },
    rescore: { type: "boolean", default: false },
    recompute: { type: "boolean", default: false },
    job: { type: "string", multiple: true },
    model: { type: "string" },
  },
});

function wholeNumber(value: string | undefined, name: string): number | undefined {
  if (value === undefined) return undefined;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0) {
    console.error(`--${name} must be a whole number.`);
    process.exit(1);
  }
  return parsed;
}

const usd = (value: number) => `$${value.toFixed(value < 1 ? 4 : 2)}`;
const percent = (value: number) => `${Math.round(value * 100)}%`;

/*
 * Rough per-job estimate for --dry-run. The shared prefix (system prompt, output schema,
 * profile) is read from the prompt cache after the first call; the job part is new input;
 * output is the JSON plus adaptive thinking at medium effort. Calibrate OUTPUT_TOKENS
 * from llm_calls after real runs.
 */
const SCHEMA_TOKENS = 1_500;
const JOB_TOKENS = 3_500;
const OUTPUT_TOKENS = 2_500;

const started = Date.now();
const db = getDb();

try {
  if (values.recompute) {
    const result = await recomputeScores(db);
    console.log(
      `Re-added ${result.checked} stored scores with the current config: ${result.changed} changed` +
        (result.skipped ? `, ${result.skipped} skipped (their levels no longer exist; re-score them)` : "") +
        ".",
    );
  } else {
    const jobIds = values.job?.map((id) => wholeNumber(id, "job") as number);
    const model = resolveTaskModel("job_score", getEnv(), values.model).model;
    let done = 0;
    let total = 0;

    const summary = await scoreJobs(
      { db, llm: getLlm() },
      {
        limit: wholeNumber(values.limit, "limit") ?? (jobIds ? jobIds.length : PREFILTER.topN),
        concurrency: wholeNumber(values.concurrency, "concurrency") ?? 3,
        dryRun: values["dry-run"],
        rescore: values.rescore || jobIds !== undefined,
        jobIds,
        modelOverride: values.model,
        runTag: `score:${new Date().toISOString()}`,
        onPlan: ({ eligible, chosen }) => {
          total = chosen.length;
          console.log(`Jobs waiting for a score (passed filters, ranked): ${eligible}`);
          console.log(`This run: ${chosen.length} on ${model}, best prefilter rank first.\n`);
          if (values["dry-run"]) {
            for (const job of chosen) {
              console.log(
                `  rank ${job.rank.toFixed(3)} · best CV match ${percent(job.similarityMax)} · ${job.title}${job.company ? ` — ${job.company}` : ""}`,
              );
            }
          }
        },
        onJob: (job) => {
          done += 1;
          const label = `${job.title}${job.company ? ` — ${job.company}` : ""}`;
          const notes = [job.capped ? "capped by a dealbreaker" : null, ...job.warnings].filter(Boolean).join("; ");
          console.log(
            `[${done}/${total}] ${String(job.score).padStart(3)} ${job.verdict.padEnd(8)} ${label} (${usd(job.costUsd)}${job.cacheReadTokens > 0 ? ", cached prefix" : ""})${notes ? ` ! ${notes}` : ""}`,
          );
        },
        onError: (job, error) => {
          done += 1;
          console.log(`[${done}/${total}] ! job ${job.id} ${job.title}: ${describeError(error)}`);
        },
      },
    );

    if (values["dry-run"]) {
      const context = await loadScoringContext(db);
      const prefix = Math.ceil((JOB_SCORE_SYSTEM.length + context.profileContent.length) / 4) + SCHEMA_TOKENS;
      const perJob = (cached: boolean) =>
        estimateLlmCostUsd(model, {
          inputTokens: JOB_TOKENS,
          outputTokens: OUTPUT_TOKENS,
          ...(cached ? { cacheReadTokens: prefix } : { cacheWriteTokens: prefix }),
        });
      const cost = summary.chosen.length > 0 ? perJob(false) + (summary.chosen.length - 1) * perJob(true) : 0;
      console.log(`\nEstimated cost: about ${usd(cost)} (${usd(perJob(true))} per job). Dry run: nothing was called or written.`);
    } else {
      const { strong, possible, weak } = summary.verdicts;
      console.log(
        `\nScored ${summary.scored} with ${model} for ${usd(summary.costUsd)}: ${strong} strong, ${possible} possible, ${weak} weak` +
          (summary.failed ? `; ${summary.failed} FAILED (picked again next run)` : "") +
          (summary.eligible > summary.chosen.length ? `. ${summary.eligible - summary.chosen.length} more wait for the next run.` : "."),
      );
      if (summary.failed > 0 && summary.scored === 0) process.exitCode = 1;
    }
  }
  console.log(`${((Date.now() - started) / 1000).toFixed(1)} s.`);
} catch (error) {
  console.error(error instanceof Error ? `${error.name}: ${error.message}` : error);
  process.exitCode = 1;
} finally {
  await closeDb();
}
