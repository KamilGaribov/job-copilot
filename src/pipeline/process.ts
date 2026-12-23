import { MAX_POSTING_AGE_DAYS } from "@config/filters";
import type { PricedModelId } from "@config/pricing";
import type { Db } from "@/db/client";
import {
  linkLlmCall,
  loadJobsForRefilter,
  loadProcessCandidates,
  loadRawForNormalize,
  saveFilterResults,
  saveNormalizedJob,
  type FilterColumns,
  type ProcessCandidate,
  type RawForNormalize,
} from "@/db/queries/jobs";
import type { Embedder } from "@/embeddings/client";
import { mapWithConcurrency } from "@/lib/concurrency";
import type { LlmClient } from "@/llm/client";
import { JOB_NORMALIZE_PROMPT_VERSION } from "@/prompts/job-normalize.v1";
import { checkRunBudget, createSpendGuard, estimateNormalizeCallUsd, type BudgetBlock } from "./budget";
import { evaluateHardFilters, type FilterResult } from "./filters";
import { normalizeJob } from "./normalize";
import { embedAndRank } from "./prefilter";
import { crossBoardSkips, prescreen, type PrescreenReason } from "./prescreen";
import { recomputeScores } from "./score-run";

/*
 * pnpm process: raw postings → pre-screen (code) → normalize (LLM) → hard filters (code)
 * → embed passed jobs and rank them against the CV (prefilter). Scoring is a separate,
 * paid step: pnpm score.
 *
 * The funnel is ordered by cost. Free checks run first and on everything; the paid LLM
 * call runs only on what survives them, and only once per posting version: a posting is
 * normalized again only when its content changed (jobs_raw.content_updated_at) or the
 * prompt version is bumped with --renormalize. Hard filters are pure code over the stored
 * output, so they re-run on every job each time, and a config change applies at once.
 */

export interface ProcessPlan {
  considered: number;
  screenedOut: Record<PrescreenReason, number>;
  crossBoard: number;
  upToDate: number;
  toNormalize: ProcessCandidate[];
}

export function planProcess(
  candidates: readonly ProcessCandidate[],
  now: Date,
  options: { renormalize?: boolean } = {},
): ProcessPlan {
  const screenedOut: Record<PrescreenReason, number> = { stale: 0, title: 0, not_remote: 0, location: 0 };
  const passing: ProcessCandidate[] = [];
  for (const candidate of candidates) {
    // A pasted job skips the pre-screen: the user already chose it.
    const result = candidate.source === "manual" ? { pass: true as const } : prescreen(candidate, now);
    if (result.pass) passing.push(candidate);
    else screenedOut[result.reason] += 1;
  }

  const skips = crossBoardSkips(passing.map((c) => ({ id: c.rawId, source: c.source, company: c.company, title: c.title })));
  const toNormalize: ProcessCandidate[] = [];
  let upToDate = 0;
  for (const candidate of passing) {
    if (skips.has(candidate.rawId)) continue;
    const stale =
      candidate.jobId === null ||
      candidate.normalizedAt === null ||
      candidate.normalizedAt < candidate.contentUpdatedAt ||
      (options.renormalize === true && candidate.normalizePromptVersion !== JOB_NORMALIZE_PROMPT_VERSION);
    if (stale) toNormalize.push(candidate);
    else upToDate += 1;
  }

  return { considered: candidates.length, screenedOut, crossBoard: skips.size, upToDate, toNormalize };
}

export function filterColumns(result: FilterResult): FilterColumns {
  return {
    hardFilterPassed: result.passed,
    hardFilterReasons: result.reasons,
    filterWarnings: result.warnings,
    hoursFit: result.hoursFit,
    salaryUsdHourlyMin: result.usdPerHour?.min ?? null,
    salaryUsdHourlyMax: result.usdPerHour?.max ?? null,
    status: result.passed ? "normalized" : "filtered_out",
  };
}

export interface ProcessedJob {
  rawId: number;
  jobId: number;
  title: string;
  company: string | null;
  filter: FilterResult;
  normalizeWarnings: string[];
  costUsd: number;
}

/** Normalize one raw posting, run the filters, save the job row. */
export async function normalizeAndSave(
  raw: RawForNormalize,
  deps: { db: Db; llm: LlmClient },
  options: { now?: Date; runTag?: string } = {},
): Promise<ProcessedJob> {
  const now = options.now ?? new Date();
  const result = await normalizeJob(raw, deps.llm, { runTag: options.runTag });
  const filter = evaluateHardFilters({ job: result.job, postedAt: raw.postedAt }, now);
  const jobId = await saveNormalizedJob(deps.db, {
    rawId: raw.rawId,
    source: raw.source,
    url: raw.url,
    postedAt: raw.postedAt,
    description: raw.description,
    normalized: result.job,
    normalizeWarnings: result.warnings,
    normalizeModel: result.model,
    normalizePromptVersion: result.promptVersion,
    ...filterColumns(filter),
  });
  await linkLlmCall(deps.db, result.llmCallId, jobId);
  return {
    rawId: raw.rawId,
    jobId,
    title: result.job.title,
    company: result.job.company,
    filter,
    normalizeWarnings: result.warnings,
    costUsd: result.costUsd,
  };
}

/** Re-run the hard filters on every stored job. Returns how many results changed. */
export async function refilterJobs(db: Db, now: Date = new Date()): Promise<{ checked: number; changed: number }> {
  const stored = await loadJobsForRefilter(db);
  const updates = stored.flatMap((job) => {
    const next = filterColumns(evaluateHardFilters({ job: job.normalized, postedAt: job.postedAt }, now));
    const same =
      next.hardFilterPassed === job.hardFilterPassed &&
      next.hoursFit === job.hoursFit &&
      next.salaryUsdHourlyMin === job.salaryUsdHourlyMin &&
      next.salaryUsdHourlyMax === job.salaryUsdHourlyMax &&
      next.hardFilterReasons.join("\n") === job.hardFilterReasons.join("\n") &&
      next.filterWarnings.join("\n") === job.filterWarnings.join("\n");
    return same ? [] : [{ id: job.id, ...next }];
  });
  await saveFilterResults(db, updates);
  return { checked: stored.length, changed: updates.length };
}

export interface ProcessOptions {
  limit?: number;
  concurrency?: number;
  dryRun?: boolean;
  renormalize?: boolean;
  runTag?: string;
  now?: Date;
  /** The normalization model, for the cost estimate. Without it there is no estimate and no guard. */
  pricedAs?: PricedModelId;
  /** Spend guard (config/budget.ts): no run above this estimate, and no call past it while running. */
  maxCostUsd?: number;
  /** Called once after planning, before any LLM call. */
  onPlan?: (plan: ProcessSummary["plan"], selected: number, estimateUsd: number | null, blocked: BudgetBlock | null) => void;
  onJob?: (job: ProcessedJob) => void;
  onError?: (rawId: number, error: unknown) => void;
}

export interface ProcessSummary {
  plan: Omit<ProcessPlan, "toNormalize"> & { toNormalize: number };
  selected: RawForNormalize[];
  normalized: number;
  failed: number;
  passed: number;
  filteredOut: number;
  costUsd: number;
  estimateUsd: number | null;
  /** Set when normalization did not start: its estimate is above maxCostUsd. */
  blocked: BudgetBlock | null;
  /** Postings not started because the money spent reached maxCostUsd (picked up next run). */
  skippedByBudget: number;
  refilter: { checked: number; changed: number } | null;
  /** Embedding and similarity step; an error string when it could not run (e.g. no OpenAI key). */
  prefilter: { embedded: number; ranked: number } | { error: string } | null;
  /** Stored scores re-added with the current config and filter facts (no LLM call). */
  recompute: { checked: number; changed: number } | null;
}

/** Rows loaded per round: keeps memory flat without a query per posting. */
const LOAD_BATCH = 50;

export interface ProcessDeps {
  db: Db;
  llm: LlmClient;
  /** Lazy, so a missing OPENAI_API_KEY only skips the prefilter step. */
  getEmbedder: () => Embedder;
}

export async function processJobs(deps: ProcessDeps, options: ProcessOptions = {}): Promise<ProcessSummary> {
  const now = options.now ?? new Date();
  const candidates = await loadProcessCandidates(deps.db, MAX_POSTING_AGE_DAYS + 1);
  const plan = planProcess(candidates, now, options);
  const chosen = options.limit !== undefined ? plan.toNormalize.slice(0, options.limit) : plan.toNormalize;
  const { pricedAs } = options;
  const estimates = new Map(chosen.map((c) => [c.rawId, pricedAs ? estimateNormalizeCallUsd(pricedAs, c.postingChars) : 0]));
  const estimateUsd = pricedAs ? [...estimates.values()].reduce((sum, value) => sum + value, 0) : null;
  const blocked = estimateUsd === null ? null : checkRunBudget(estimateUsd, options.maxCostUsd);

  const summary: ProcessSummary = {
    plan: { ...plan, toNormalize: plan.toNormalize.length },
    selected: [],
    normalized: 0,
    failed: 0,
    passed: 0,
    filteredOut: 0,
    costUsd: 0,
    estimateUsd,
    blocked,
    skippedByBudget: 0,
    refilter: null,
    prefilter: null,
    recompute: null,
  };
  options.onPlan?.(summary.plan, chosen.length, estimateUsd, blocked);
  if (blocked && !options.dryRun) return summary;

  const guard = createSpendGuard(pricedAs ? options.maxCostUsd : undefined);
  for (let i = 0; i < chosen.length; i += LOAD_BATCH) {
    const raws = await loadRawForNormalize(
      deps.db,
      chosen.slice(i, i + LOAD_BATCH).map((c) => c.rawId),
    );
    summary.selected.push(...raws);
    if (options.dryRun) continue;
    await mapWithConcurrency(raws, options.concurrency ?? 4, async (raw) => {
      const estimate = estimates.get(raw.rawId) ?? 0;
      if (!guard.tryStart(estimate)) {
        summary.skippedByBudget += 1;
        return;
      }
      try {
        const job = await normalizeAndSave(raw, deps, { now, runTag: options.runTag });
        guard.finish(estimate, job.costUsd);
        summary.normalized += 1;
        summary.costUsd += job.costUsd;
        if (job.filter.passed) summary.passed += 1;
        else summary.filteredOut += 1;
        options.onJob?.(job);
      } catch (error) {
        guard.finish(estimate, estimate);
        // One bad posting must not stop the batch. Its llm_calls row holds the error,
        // and it is retried on the next run because it still has no job row.
        summary.failed += 1;
        options.onError?.(raw.rawId, error);
      }
    });
  }

  if (options.dryRun) return summary;
  summary.refilter = await refilterJobs(deps.db, now);
  try {
    summary.prefilter = await embedAndRank(deps, { maxAgeDays: MAX_POSTING_AGE_DAYS, runTag: options.runTag });
  } catch (error) {
    // Normalized and filtered jobs are saved either way; the next run embeds what is missing.
    summary.prefilter = { error: error instanceof Error ? error.message : String(error) };
  }
  const recompute = await recomputeScores(deps.db);
  summary.recompute = { checked: recompute.checked, changed: recompute.changed };
  return summary;
}
