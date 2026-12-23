import { estimateLlmCostUsd, type PricedModelId } from "@config/pricing";
import { MAX_DESCRIPTION_CHARS } from "@/prompts/job-normalize.v1";

/*
 * Cost estimates for the batch commands, used by the spend guard (config/budget.ts) and
 * by --dry-run. About 4 characters per token for English text. The token constants are
 * calibrated on real runs (llm_calls averages) and rounded up, so the guard errs on the
 * side of stopping.
 */

const tokens = (chars: number) => Math.ceil(chars / 4);

/** job_score, measured 2026-12-24: 1,477 new input, 647 output, 4,725 cached prefix tokens on average. */
export const SCORE_ESTIMATE = { jobOverheadTokens: 400, outputTokens: 800, schemaTokens: 1_500 } as const;

/** job_normalize, measured 2026-12-23: 5,825 input (about 5,000 fixed) and 582 output tokens on average. */
export const NORMALIZE_ESTIMATE = { fixedTokens: 5_000, outputTokens: 650 } as const;

/** One scoring call: the job's own text at full price, the shared prefix from the cache (or written to it). */
export function estimateScoreCallUsd(
  model: PricedModelId,
  input: { prefixChars: number; descriptionChars: number; cachedPrefix: boolean },
): number {
  const prefix = tokens(input.prefixChars) + SCORE_ESTIMATE.schemaTokens;
  return estimateLlmCostUsd(model, {
    inputTokens: tokens(Math.min(input.descriptionChars, MAX_DESCRIPTION_CHARS)) + SCORE_ESTIMATE.jobOverheadTokens,
    outputTokens: SCORE_ESTIMATE.outputTokens,
    ...(input.cachedPrefix ? { cacheReadTokens: prefix } : { cacheWriteTokens: prefix }),
  });
}

/** A scoring run: the first call writes the prefix to the cache, the rest read it. */
export function estimateScoreRunUsd(model: PricedModelId, prefixChars: number, descriptionChars: readonly number[]): number {
  return descriptionChars.reduce(
    (sum, chars, index) => sum + estimateScoreCallUsd(model, { prefixChars, descriptionChars: chars, cachedPrefix: index > 0 }),
    0,
  );
}

/** One normalization call (the fixed part is the system prompt plus the output schema). */
export function estimateNormalizeCallUsd(model: PricedModelId, postingChars: number): number {
  return estimateLlmCostUsd(model, {
    inputTokens: NORMALIZE_ESTIMATE.fixedTokens + tokens(Math.min(postingChars, MAX_DESCRIPTION_CHARS)),
    outputTokens: NORMALIZE_ESTIMATE.outputTokens,
  });
}

export function estimateNormalizeRunUsd(model: PricedModelId, postingChars: readonly number[]): number {
  return postingChars.reduce((sum, chars) => sum + estimateNormalizeCallUsd(model, chars), 0);
}

/** Set when a run did not start because its estimate is above the limit. */
export interface BudgetBlock {
  estimateUsd: number;
  limitUsd: number;
}

export function checkRunBudget(estimateUsd: number, limitUsd: number | undefined): BudgetBlock | null {
  return limitUsd !== undefined && estimateUsd > limitUsd ? { estimateUsd, limitUsd } : null;
}

/**
 * Tracks money spent during a run and refuses to start a call that would pass the limit.
 * Calls run concurrently, so the calls already in flight are counted at their estimate.
 */
export function createSpendGuard(limitUsd: number | undefined) {
  let spent = 0;
  let reserved = 0;
  return {
    /** Reserve room for a call; false means: do not start it. */
    tryStart(estimateUsd: number): boolean {
      if (limitUsd !== undefined && spent + reserved + estimateUsd > limitUsd) return false;
      reserved += estimateUsd;
      return true;
    },
    /** A call finished (or failed): swap its estimate for what it really cost. */
    finish(estimateUsd: number, actualUsd: number) {
      reserved -= estimateUsd;
      spent += actualUsd;
    },
    get spentUsd() {
      return spent;
    },
  };
}
