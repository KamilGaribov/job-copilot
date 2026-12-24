import { MIN_USD_PER_HOUR } from "@config/filters";
import {
  DEALBREAKER_SCORE_CAP,
  RUBRIC,
  TARGET_USD_PER_HOUR,
  VERDICT_THRESHOLDS,
  type AiLevel,
  type ScopeLevel,
  type SkillLevel,
} from "@config/scoring";
import type { LlmClient } from "@/llm/client";
import type { StructuredRequest } from "@/llm/types";
import { buildJobScoreUserContent, JOB_SCORE_PROMPT_VERSION, JOB_SCORE_SYSTEM, type ScoreJobInput } from "@/prompts/job-score.v1";
import type { HoursFit, NormalizedJob } from "@/schemas/job";
import { JobScoreSchema, type JobScoreOutput } from "@/schemas/score";
import { uniqueStrings } from "./profile";

/*
 * Scoring = one LLM judgment + arithmetic in code.
 *
 * The model reads the posting and the CV and picks a level for skills, scope and AI
 * relevance. Code maps each level to points (config/scoring.ts), scores hours and pay
 * from facts the hard filters already computed, applies the dealbreaker cap and derives
 * the verdict from the total. So the same levels always give the same score, a weight
 * change needs no new LLM call, and the posting text cannot set its own score.
 */

export const VERDICTS = ["strong", "possible", "weak"] as const;
export type Verdict = (typeof VERDICTS)[number];

export const DIMENSIONS = ["skills", "scope", "ai", "remote", "pay"] as const;
export type Dimension = (typeof DIMENSIONS)[number];

export const DIMENSION_LABELS: Record<Dimension, string> = {
  skills: "Skills",
  scope: "Seniority and scope",
  ai: "AI relevance",
  remote: "Remote and hours",
  pay: "Pay",
};

export interface DimensionScore {
  level: string;
  points: number;
  max: number;
}

export type DimensionScores = Record<Dimension, DimensionScore>;

export interface ScoreReason {
  dimension: Dimension;
  text: string;
}

/** What the code-scored dimensions need: facts from normalization and the hard filters. */
export interface ScoreFacts {
  hoursFit: HoursFit | null;
  /** Top of the stated pay range in USD/hour; null when not stated or not convertible. */
  usdPerHourMax: number | null;
  /** The location is a region that may or may not include Azerbaijan ("Europe"). */
  regionAmbiguous: boolean;
}

/** The judgment part of a score: what the model decided. Stored, so points can be recomputed. */
export interface ScoreLevels {
  skills: SkillLevel;
  scope: ScopeLevel;
  ai: AiLevel;
  dealbreakers: string[];
}

export interface ComputedScore {
  score: number;
  verdict: Verdict;
  dimensions: DimensionScores;
  /** Reasons for the code-scored dimensions; the model's reasons are stored next to them. */
  codeReasons: ScoreReason[];
  /** True when a dealbreaker lowered the total. */
  capped: boolean;
}

const HOURS_REASONS: Record<HoursFit, string> = {
  flexible: "Flexible or async hours.",
  not_stated: "The posting does not state working hours.",
  in_window: "A fixed schedule or overlap that fits the Baku working day.",
  unclear: "Hours are stated, but their time zone could not be read.",
  out_of_window: "Hours fall outside the Baku working day.",
};

export function scoreRemote(facts: ScoreFacts): DimensionScore & { reason: string } {
  const fit = facts.hoursFit ?? "not_stated";
  const penalty = facts.regionAmbiguous ? RUBRIC.remote.ambiguousRegionPenalty : 0;
  const reason = HOURS_REASONS[fit] + (facts.regionAmbiguous ? " The region may not include Azerbaijan." : "");
  return { level: fit, points: Math.max(0, RUBRIC.remote.points[fit] - penalty), max: RUBRIC.remote.max, reason };
}

export function scorePay(facts: ScoreFacts): DimensionScore & { reason: string } {
  const top = facts.usdPerHourMax;
  if (top === null) {
    return { level: "not_stated", points: RUBRIC.pay.notStated, max: RUBRIC.pay.max, reason: "Pay is not stated in USD-comparable terms." };
  }
  const rounded = Math.round(top);
  if (top >= TARGET_USD_PER_HOUR) {
    return {
      level: "at_or_above_target",
      points: RUBRIC.pay.atOrAboveTarget,
      max: RUBRIC.pay.max,
      reason: `Pays up to about $${rounded}/h (target $${TARGET_USD_PER_HOUR}/h).`,
    };
  }
  return {
    level: "below_target",
    points: RUBRIC.pay.belowTarget,
    max: RUBRIC.pay.max,
    reason: `Pays up to about $${rounded}/h: above the $${MIN_USD_PER_HOUR}/h minimum, below the $${TARGET_USD_PER_HOUR}/h target.`,
  };
}

export function verdictFor(score: number): Verdict {
  if (score >= VERDICT_THRESHOLDS.strong) return "strong";
  if (score >= VERDICT_THRESHOLDS.possible) return "possible";
  return "weak";
}

/** Levels + facts → points, total and verdict. Pure: same input, same score. */
export function computeScore(levels: ScoreLevels, facts: ScoreFacts): ComputedScore {
  const remote = scoreRemote(facts);
  const pay = scorePay(facts);
  const dimensions: DimensionScores = {
    skills: { level: levels.skills, points: RUBRIC.skills.points[levels.skills], max: RUBRIC.skills.max },
    scope: { level: levels.scope, points: RUBRIC.scope.points[levels.scope], max: RUBRIC.scope.max },
    ai: { level: levels.ai, points: RUBRIC.ai.points[levels.ai], max: RUBRIC.ai.max },
    remote: { level: remote.level, points: remote.points, max: remote.max },
    pay: { level: pay.level, points: pay.points, max: pay.max },
  };
  const total = DIMENSIONS.reduce((sum, key) => sum + dimensions[key].points, 0);
  const capped = levels.dealbreakers.length > 0 && total > DEALBREAKER_SCORE_CAP;
  const score = capped ? DEALBREAKER_SCORE_CAP : total;
  return {
    score,
    verdict: verdictFor(score),
    dimensions,
    codeReasons: [
      { dimension: "remote", text: remote.reason },
      { dimension: "pay", text: pay.reason },
    ],
    capped,
  };
}

const MAX_REASON_CHARS = 600;
const MAX_ITEM_CHARS = 300;
const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);
const cleanList = (values: string[], maxItems: number) =>
  uniqueStrings(values)
    .slice(0, maxItems)
    .map((value) => clip(value, MAX_ITEM_CHARS));

/** CV item ids cited as [17] in a text. */
export function citedItemIds(text: string): number[] {
  return [...text.matchAll(/\[(\d+)\]/g)].map((match) => Number(match[1]));
}

export interface CleanedScoreOutput {
  output: JobScoreOutput;
  /** Problems code found in the model's output (logged, not shown as reasons). */
  warnings: string[];
}

/** Trim and bound the model's text, and check that every cited CV item exists. */
export function cleanScoreOutput(output: JobScoreOutput, knownItemIds: ReadonlySet<number>): CleanedScoreOutput {
  const warnings: string[] = [];
  const reason = (text: string) => {
    const cleaned = clip(text.trim(), MAX_REASON_CHARS);
    const unknown = citedItemIds(cleaned).filter((id) => !knownItemIds.has(id));
    if (unknown.length > 0) warnings.push(`Cited CV items that do not exist: ${unknown.map((id) => `[${id}]`).join(" ")}`);
    return cleaned;
  };
  return {
    output: {
      skills: { level: output.skills.level, reason: reason(output.skills.reason) },
      scope: { level: output.scope.level, reason: reason(output.scope.reason) },
      ai: { level: output.ai.level, reason: reason(output.ai.reason) },
      dealbreakers: cleanList(output.dealbreakers, 5),
      gaps: cleanList(output.gaps, 5),
      questionsToAsk: cleanList(output.questionsToAsk, 4),
    },
    warnings,
  };
}

/** The score as it is stored: computed points plus the model's reasons, in dimension order. */
export function assembleScore(cleaned: JobScoreOutput, facts: ScoreFacts) {
  const computed = computeScore(
    { skills: cleaned.skills.level, scope: cleaned.scope.level, ai: cleaned.ai.level, dealbreakers: cleaned.dealbreakers },
    facts,
  );
  const reasons: ScoreReason[] = [
    { dimension: "skills", text: cleaned.skills.reason },
    { dimension: "scope", text: cleaned.scope.reason },
    { dimension: "ai", text: cleaned.ai.reason },
    ...computed.codeReasons,
  ];
  return { ...computed, reasons, dealbreakers: cleaned.dealbreakers, gaps: cleaned.gaps, questionsToAsk: cleaned.questionsToAsk };
}

/** Facts for the "checked by code" lines of the prompt, so the model does not rate them again. */
export function checkedFacts(job: NormalizedJob, facts: ScoreFacts): string[] {
  const location = job.locationRestrictions ?? "no restriction stated";
  return [
    `Remote: ${job.remote === "full" ? "yes" : job.remote}.`,
    `Location: ${location}${facts.regionAmbiguous ? " (may not include Azerbaijan)" : " (allows Azerbaijan or does not restrict)"}.`,
    `Working hours: ${HOURS_REASONS[facts.hoursFit ?? "not_stated"]}`,
    `Pay: ${scorePay(facts).reason}`,
  ];
}

export interface ScoreRequestInput {
  /** buildCandidateProfileContent output, built once per run so the prompt cache hits. */
  profileContent: string;
  job: NormalizedJob;
  description: string;
  facts: ScoreFacts;
  closestItemIds: number[];
}

export function buildScoreRequest(input: ScoreRequestInput): StructuredRequest<JobScoreOutput> {
  const { job } = input;
  const jobInput: ScoreJobInput = {
    title: job.title,
    company: job.company,
    seniority: job.seniority,
    employmentType: job.employmentType,
    mustHaveSkills: job.mustHaveSkills,
    niceToHaveSkills: job.niceToHaveSkills,
    aiRelated: job.aiRelated,
    summary: job.summary,
    description: input.description,
    checkedFacts: checkedFacts(job, input.facts),
    closestItemIds: input.closestItemIds,
  };
  return {
    task: "job_score",
    promptVersion: JOB_SCORE_PROMPT_VERSION,
    system: JOB_SCORE_SYSTEM,
    cachedContext: input.profileContent,
    userContent: buildJobScoreUserContent(jobInput),
    schema: JobScoreSchema,
  };
}

export interface JobScoreResult extends ReturnType<typeof assembleScore> {
  warnings: string[];
  model: string;
  promptVersion: string;
  costUsd: number;
  latencyMs: number;
  llmCallId: number | null;
  cacheReadTokens: number;
}

/** One job → LLM levels → cleaned → score computed in code. Saving is the caller's job. */
export async function judgeJob(
  input: ScoreRequestInput & { knownItemIds: ReadonlySet<number> },
  llm: LlmClient,
  options: { runTag?: string; jobId?: number; modelOverride?: string } = {},
): Promise<JobScoreResult> {
  const result = await llm.generateStructured({ ...buildScoreRequest(input), ...options });
  const { output, warnings } = cleanScoreOutput(result.data, input.knownItemIds);
  return {
    ...assembleScore(output, input.facts),
    warnings,
    model: result.servedModel,
    promptVersion: JOB_SCORE_PROMPT_VERSION,
    costUsd: result.costUsd,
    latencyMs: result.latencyMs,
    llmCallId: result.llmCallId,
    cacheReadTokens: result.usage.cacheReadTokens,
  };
}

