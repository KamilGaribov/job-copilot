import { MAX_POSTING_AGE_DAYS } from "@config/filters";
import { AI_LEVELS, PREFILTER, SCOPE_LEVELS, SKILL_LEVELS, type AiLevel, type ScopeLevel, type SkillLevel } from "@config/scoring";
import type { Db } from "@/db/client";
import { getProfileView } from "@/db/queries/profile";
import {
  closestProfileItems,
  loadJobForScoring,
  loadLatestScores,
  loadScoreCandidates,
  saveScore,
  updateComputedScores,
  type ScoreCandidate,
} from "@/db/queries/scoring";
import { mapWithConcurrency } from "@/lib/concurrency";
import type { LlmClient } from "@/llm/client";
import { buildCandidateProfileContent, type ScoreProfileInput } from "@/prompts/job-score.v1";
import type { HoursFit, NormalizedJob } from "@/schemas/job";
import { checkRegion } from "./filters";
import { computeScore, DIMENSIONS, judgeJob, type ScoreFacts, type ScoreLevels, type ScoreReason, type Verdict } from "./score";

/*
 * pnpm score: pick the top N passed jobs by prefilter rank, score each with the LLM,
 * save the score. The candidate profile is built once per run, so every call shares the
 * same cached prompt prefix.
 */

export class NoProfileError extends Error {
  override name = "NoProfileError";
  constructor() {
    super("There is no profile with CV items yet. Upload a CV on /profile first.");
  }
}

export interface ScoringContext {
  profileContent: string;
  knownItemIds: ReadonlySet<number>;
}

export async function loadScoringContext(db: Db): Promise<ScoringContext> {
  const view = await getProfileView(db);
  if (!view || view.items.length === 0) throw new NoProfileError();
  const profile: ScoreProfileInput = {
    yearsExperience: view.summary?.yearsExperience ?? null,
    titles: view.summary?.titles ?? [],
    coreSkills: view.summary?.coreSkills ?? [],
    aiSkills: view.summary?.aiSkills ?? [],
    positioning: view.positioning,
    items: view.items.map(({ id, text, context, skills }) => ({ id, text, context, skills })),
  };
  return { profileContent: buildCandidateProfileContent(profile), knownItemIds: new Set(view.items.map((item) => item.id)) };
}

/** Facts for the code-scored dimensions, from the stored job row. */
export function factsFor(job: {
  normalized: NormalizedJob;
  hoursFit: HoursFit | null;
  salaryUsdHourlyMax: number | null;
  salaryUsdHourlyMin: number | null;
}): ScoreFacts {
  return {
    hoursFit: job.hoursFit,
    usdPerHourMax: job.salaryUsdHourlyMax ?? job.salaryUsdHourlyMin,
    regionAmbiguous: checkRegion(job.normalized).warning !== undefined,
  };
}

export interface ScoredJob {
  jobId: number;
  title: string;
  company: string | null;
  score: number;
  verdict: Verdict;
  capped: boolean;
  costUsd: number;
  cacheReadTokens: number;
  warnings: string[];
}

/** Score one job and save it. Throws on LLM or validation failure (the llm_calls row keeps the error). */
export async function scoreAndSave(
  jobId: number,
  deps: { db: Db; llm: LlmClient },
  context: ScoringContext,
  options: { runTag?: string; modelOverride?: string } = {},
): Promise<ScoredJob> {
  const job = await loadJobForScoring(deps.db, jobId);
  if (!job) throw new Error(`Job ${jobId} does not exist`);
  const closest = await closestProfileItems(deps.db, jobId, PREFILTER.closestItems);
  const result = await judgeJob(
    {
      profileContent: context.profileContent,
      knownItemIds: context.knownItemIds,
      job: job.normalized,
      description: job.description,
      facts: factsFor(job),
      closestItemIds: closest.map((item) => item.id),
    },
    deps.llm,
    { ...options, jobId },
  );
  await saveScore(deps.db, {
    jobId,
    model: result.model,
    promptVersion: result.promptVersion,
    score: result.score,
    verdict: result.verdict,
    dimensionScores: result.dimensions,
    reasons: result.reasons,
    dealbreakers: result.dealbreakers,
    gaps: result.gaps,
    questionsToAsk: result.questionsToAsk,
    llmCallId: result.llmCallId,
  });
  return {
    jobId,
    title: job.normalized.title,
    company: job.normalized.company,
    score: result.score,
    verdict: result.verdict,
    capped: result.capped,
    costUsd: result.costUsd,
    cacheReadTokens: result.cacheReadTokens,
    warnings: result.warnings,
  };
}

export interface ScoreRunOptions {
  limit?: number;
  concurrency?: number;
  dryRun?: boolean;
  rescore?: boolean;
  jobIds?: readonly number[];
  runTag?: string;
  modelOverride?: string;
  onPlan?: (plan: { eligible: number; chosen: ScoreCandidate[] }) => void;
  onJob?: (job: ScoredJob) => void;
  onError?: (candidate: ScoreCandidate, error: unknown) => void;
}

export interface ScoreRunSummary {
  eligible: number;
  chosen: ScoreCandidate[];
  scored: number;
  failed: number;
  costUsd: number;
  verdicts: Record<Verdict, number>;
}

export async function scoreJobs(deps: { db: Db; llm: LlmClient }, options: ScoreRunOptions = {}): Promise<ScoreRunSummary> {
  const context = await loadScoringContext(deps.db);
  const candidates = await loadScoreCandidates(deps.db, {
    maxAgeDays: MAX_POSTING_AGE_DAYS,
    rescore: options.rescore ?? false,
    jobIds: options.jobIds,
  });
  const chosen = candidates.slice(0, options.limit ?? PREFILTER.topN);
  const summary: ScoreRunSummary = {
    eligible: candidates.length,
    chosen,
    scored: 0,
    failed: 0,
    costUsd: 0,
    verdicts: { strong: 0, possible: 0, weak: 0 },
  };
  options.onPlan?.({ eligible: candidates.length, chosen });
  if (options.dryRun || chosen.length === 0) return summary;

  const run = async (candidate: ScoreCandidate) => {
    try {
      const job = await scoreAndSave(candidate.id, deps, context, { runTag: options.runTag, modelOverride: options.modelOverride });
      summary.scored += 1;
      summary.costUsd += job.costUsd;
      summary.verdicts[job.verdict] += 1;
      options.onJob?.(job);
    } catch (error) {
      // One failure must not stop the run; the job stays unscored and is picked again next time.
      summary.failed += 1;
      options.onError?.(candidate, error);
    }
  };

  // The first call writes the shared prefix (system prompt + profile) to the prompt cache;
  // starting the rest after it lets them all read it instead of each writing its own copy.
  const [first, ...rest] = chosen;
  if (first) await run(first);
  await mapWithConcurrency(rest, options.concurrency ?? 3, run);
  return summary;
}

// ---------------------------------------------------------------------------
// Recompute: new weights or facts, same LLM levels
// ---------------------------------------------------------------------------

const isOneOf = <T extends string>(values: readonly T[], value: unknown): value is T =>
  typeof value === "string" && (values as readonly string[]).includes(value);

/**
 * Re-add every stored score with the current config and the current hard-filter facts.
 * No LLM call: the levels the model chose are stored. Runs after every `pnpm process`
 * (a filter change can change the hours fit) and on `pnpm score --recompute`.
 */
export async function recomputeScores(db: Db): Promise<{ checked: number; changed: number; skipped: number }> {
  const rows = await loadLatestScores(db);
  let skipped = 0;
  const updates = rows.flatMap((row) => {
    const { skills, scope, ai } = row.dimensionScores;
    if (!isOneOf<SkillLevel>(SKILL_LEVELS, skills?.level) || !isOneOf<ScopeLevel>(SCOPE_LEVELS, scope?.level) || !isOneOf<AiLevel>(AI_LEVELS, ai?.level)) {
      // A level renamed in config since this score was made: it needs a real re-score.
      skipped += 1;
      return [];
    }
    const levels: ScoreLevels = { skills: skills.level, scope: scope.level, ai: ai.level, dealbreakers: row.dealbreakers };
    const computed = computeScore(levels, factsFor(row));
    const reasons = [...row.reasons.filter((reason) => reason.dimension !== "remote" && reason.dimension !== "pay"), ...computed.codeReasons];
    // Field by field: jsonb does not keep object key order, so comparing JSON strings would not work.
    const sameDimensions = DIMENSIONS.every((key) => {
      const before = row.dimensionScores[key];
      const after = computed.dimensions[key];
      return before?.level === after.level && before.points === after.points && before.max === after.max;
    });
    const reasonKey = (list: readonly ScoreReason[]) => list.map((reason) => `${reason.dimension}:${reason.text}`).join("\n");
    const same = sameDimensions && reasonKey(reasons) === reasonKey(row.reasons);
    return same
      ? []
      : [{ scoreId: row.scoreId, jobId: row.jobId, score: computed.score, verdict: computed.verdict, dimensionScores: computed.dimensions, reasons }];
  });
  await updateComputedScores(db, updates);
  return { checked: rows.length, changed: updates.length, skipped };
}
