import type { HoursFit } from "@/schemas/job";

/**
 * Semantic prefilter and scoring settings (Milestone 5).
 *
 * The score is out of 100 and is always added up in code. Three dimensions need
 * judgment, so the model reads the posting and picks one anchored level for each:
 * skills, seniority/scope and AI relevance. Two dimensions are facts the pipeline
 * already knows exactly (hours fit, stated pay), so code scores them and the model
 * never sees them as something to rate. Changing a weight or a threshold here
 * re-scores every job for free (`pnpm score --recompute`): the levels are stored.
 */

// ---------------------------------------------------------------------------
// Prefilter (embeddings)
// ---------------------------------------------------------------------------

export const PREFILTER = {
  /** Jobs sent to the LLM per `pnpm score` run, best prefilter rank first (spec default 40). */
  topN: 40,
  /**
   * Rank = weights.max × best single CV item similarity + weights.mean × mean over all
   * items. The best item finds a job that matches one strong part of the CV; the mean
   * rewards jobs that match the profile as a whole.
   */
  weights: { max: 0.7, mean: 0.3 },
  /** CV items shown to the scorer and on /jobs/[id] as the closest matches. */
  closestItems: 5,
} as const;

// ---------------------------------------------------------------------------
// Rubric (spec 7.5: skills 40, seniority/scope 20, AI 15, remote/timezone 15, pay 10)
// ---------------------------------------------------------------------------

export const SKILL_LEVELS = ["strong", "good", "partial", "weak", "none"] as const;
export const SCOPE_LEVELS = ["ideal", "good", "stretch", "mismatch"] as const;
export const AI_LEVELS = ["core", "significant", "minor", "none"] as const;
export type SkillLevel = (typeof SKILL_LEVELS)[number];
export type ScopeLevel = (typeof SCOPE_LEVELS)[number];
export type AiLevel = (typeof AI_LEVELS)[number];

/** Points per level. The first level of each dimension is its maximum. */
export const RUBRIC = {
  skills: { max: 40, points: { strong: 40, good: 30, partial: 18, weak: 8, none: 0 } satisfies Record<SkillLevel, number> },
  scope: { max: 20, points: { ideal: 20, good: 15, stretch: 8, mismatch: 0 } satisfies Record<ScopeLevel, number> },
  ai: { max: 15, points: { core: 15, significant: 10, minor: 4, none: 0 } satisfies Record<AiLevel, number> },
  /** Code-scored from the hard filters' hours fit; the order is the user's ranking. */
  remote: {
    max: 15,
    points: { flexible: 15, not_stated: 10, in_window: 8, unclear: 6, out_of_window: 0 } satisfies Record<HoursFit, number>,
    /** Taken off when the region is ambiguous for Azerbaijan ("Europe", "Asia"). */
    ambiguousRegionPenalty: 4,
  },
  /** Code-scored from stated pay in USD/hour (top of the range, like the hard filter). */
  pay: { max: 10, atOrAboveTarget: 10, notStated: 5, belowTarget: 3 },
} as const;

/** The spec's target rate. The hard minimum ($35/h) lives in config/filters.ts. */
export const TARGET_USD_PER_HOUR = 40;

/** Verdict from the total. Tune these against labeled jobs in the Milestone 7 evals. */
export const VERDICT_THRESHOLDS = { strong: 70, possible: 50 } as const;

/** A job with a dealbreaker the code filters missed (work permit, relocation, language) is capped here: a weak match. */
export const DEALBREAKER_SCORE_CAP = VERDICT_THRESHOLDS.possible - 1;
