/**
 * Turn raw postings into normalized, filtered, ranked jobs.
 *   pnpm process                   pre-screen, normalize what is new or changed, run hard filters,
 *                                  embed passed jobs and rank them against the CV
 *   pnpm process --dry-run         show the funnel and the estimated cost, call nothing
 *   pnpm process --limit 20        normalize at most 20 postings (newest first)
 *   pnpm process --filters-only    re-run the hard filters on stored jobs (after editing config/filters.ts)
 *   pnpm process --renormalize     also redo jobs normalized with an older prompt version
 *   pnpm process --concurrency 2   LLM calls in flight (default 4)
 *   pnpm process --max-cost 3      allow a run estimated above the $1 spend guard (config/budget.ts)
 */
import { parseArgs } from "node:util";
import { RUN_BUDGET_USD } from "@config/budget";
import { resolveTaskModel } from "@config/models";
import { SOURCE_LABELS } from "@config/sources";
import { closeDb, getDb } from "@/db/client";
import { getEnv } from "@/env";
import { getEmbedder } from "@/embeddings";
import { describeError, getLlm } from "@/llm";
import { processJobs, refilterJobs, type ProcessedJob } from "@/pipeline/process";
import { recomputeScores } from "@/pipeline/score-run";

const { values } = parseArgs({
  options: {
    limit: { type: "string" },
    concurrency: { type: "string", default: "4" },
    "dry-run": { type: "boolean", default: false },
    "filters-only": { type: "boolean", default: false },
    renormalize: { type: "boolean", default: false },
    "max-cost": { type: "string" },
  },
});

function positiveInt(value: string | undefined, name: string): number | undefined {
  if (value === undefined) return undefined;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0) {
    console.error(`--${name} must be a whole number.`);
    process.exit(1);
  }
  return parsed;
}

const number = (value: number) => value.toLocaleString("en-US");
const usd = (value: number) => `$${value.toFixed(value < 1 ? 4 : 2)}`;

function maxCost(value: string | undefined): number {
  if (value === undefined) return RUN_BUDGET_USD;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    console.error("--max-cost must be a positive number of US dollars, e.g. --max-cost 3");
    process.exit(1);
  }
  return parsed;
}

function budgetMessage(block: { estimateUsd: number; limitUsd: number }): string {
  return (
    `Stopped before any LLM call: this run is estimated at ${usd(block.estimateUsd)}, above the ${usd(block.limitUsd)} limit per run. ` +
    `Use --limit to do less, or allow it with --max-cost ${Math.ceil(block.estimateUsd)}.`
  );
}

const started = Date.now();
const now = new Date();
const db = getDb();

try {
  if (values["filters-only"]) {
    const result = await refilterJobs(db, now);
    console.log(`Hard filters re-run on ${number(result.checked)} jobs: ${number(result.changed)} changed.`);
    const scores = await recomputeScores(db);
    if (scores.checked > 0) console.log(`Scores re-added with the current config: ${number(scores.changed)} of ${number(scores.checked)} changed.`);
  } else {
    const limit = positiveInt(values.limit, "limit");
    const concurrency = positiveInt(values.concurrency, "concurrency") ?? 4;
    const model = resolveTaskModel("job_normalize", getEnv()).model;
    const limitUsd = maxCost(values["max-cost"]);
    let done = 0;
    let total = 0;

    const summary = await processJobs(
      { db, llm: getLlm(), getEmbedder },
      {
        limit,
        concurrency,
        dryRun: values["dry-run"],
        renormalize: values.renormalize,
        runTag: `process:${now.toISOString()}`,
        now,
        pricedAs: model,
        maxCostUsd: limitUsd,
        onPlan: (plan, selected, estimateUsd) => {
          total = selected;
          const screened = Object.entries(plan.screenedOut)
            .map(([reason, count]) => `${reason} ${number(count)}`)
            .join(", ");
          console.log(`Candidates (originals posted within the age limit): ${number(plan.considered)}`);
          console.log(`Pre-screened out: ${screened}`);
          console.log(`Listed on another board too (kept one copy): ${number(plan.crossBoard)}`);
          console.log(`Already normalized and unchanged: ${number(plan.upToDate)}`);
          console.log(
            `To normalize: ${number(plan.toNormalize)}${limit !== undefined ? ` (limit ${limit}: ${number(selected)})` : ""}` +
              (estimateUsd !== null && selected > 0 ? `, estimated ${usd(estimateUsd)} on ${model} (limit ${usd(limitUsd)})` : "") +
              "\n",
          );
        },
        onJob: (job: ProcessedJob) => {
          done += 1;
          const label = `${job.title}${job.company ? ` — ${job.company}` : ""}`;
          const outcome = job.filter.passed ? `passed (hours: ${job.filter.hoursFit})` : job.filter.reasons.join("; ");
          console.log(`[${done}/${total}] ${job.filter.passed ? "✓" : "✗"} ${label}: ${outcome}`);
        },
        onError: (rawId, error) => {
          done += 1;
          console.log(`[${done}/${total}] ! raw posting ${rawId}: ${describeError(error)}`);
        },
      },
    );

    if (values["dry-run"]) {
      const bySource = new Map<string, number>();
      for (const raw of summary.selected) bySource.set(raw.source, (bySource.get(raw.source) ?? 0) + 1);
      console.log(
        `  by source: ${[...bySource].map(([source, count]) => `${SOURCE_LABELS[source as keyof typeof SOURCE_LABELS]} ${count}`).join(", ")}`,
      );
      console.log(`Estimated cost on ${model}: about ${usd(summary.estimateUsd ?? 0)} (dry run: nothing was called or written).`);
      if (summary.blocked) console.log(budgetMessage(summary.blocked));
    } else if (summary.blocked) {
      console.log(budgetMessage(summary.blocked));
      process.exitCode = 1;
    } else {
      console.log(
        `\nNormalized ${number(summary.normalized)} with ${model} for ${usd(summary.costUsd)}` +
          (summary.failed ? `, ${number(summary.failed)} FAILED (retried next run)` : "") +
          (summary.skippedByBudget ? `, ${number(summary.skippedByBudget)} left for the next run (spend limit ${usd(limitUsd)} reached)` : "") +
          `. Passed the hard filters: ${number(summary.passed)}, filtered out: ${number(summary.filteredOut)}.`,
      );
      if (summary.refilter) {
        console.log(`Hard filters re-checked on ${number(summary.refilter.checked)} stored jobs: ${number(summary.refilter.changed)} changed.`);
      }
      if (summary.prefilter && "error" in summary.prefilter) {
        console.log(`Prefilter skipped: ${summary.prefilter.error}`);
      } else if (summary.prefilter) {
        console.log(
          `Prefilter: embedded ${number(summary.prefilter.embedded)} new jobs, similarity refreshed on ${number(summary.prefilter.ranked)}. Next: pnpm score.`,
        );
      }
      if (summary.recompute && summary.recompute.changed > 0) {
        console.log(`Scores re-added after filter changes: ${number(summary.recompute.changed)} of ${number(summary.recompute.checked)} changed.`);
      }
      if (summary.failed > 0 && summary.normalized === 0) process.exitCode = 1;
    }
  }
  console.log(`${((Date.now() - started) / 1000).toFixed(1)} s.`);
} catch (error) {
  console.error(error instanceof Error ? `${error.name}: ${error.message}` : error);
  process.exitCode = 1;
} finally {
  await closeDb();
}
