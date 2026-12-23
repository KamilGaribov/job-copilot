import { describe, expect, it } from "vitest";
import { estimateLlmCostUsd } from "@config/pricing";
import {
  checkRunBudget,
  createSpendGuard,
  estimateNormalizeRunUsd,
  estimateScoreCallUsd,
  estimateScoreRunUsd,
  SCORE_ESTIMATE,
} from "./budget";

describe("cost estimates", () => {
  it("prices only the first scoring call with a cache write", () => {
    const first = estimateScoreCallUsd("claude-opus-5-5", { prefixChars: 16_000, descriptionChars: 4_000, cachedPrefix: false });
    const later = estimateScoreCallUsd("claude-opus-5-5", { prefixChars: 16_000, descriptionChars: 4_000, cachedPrefix: true });
    expect(first).toBeGreaterThan(later);
    expect(estimateScoreRunUsd("claude-opus-5-5", 16_000, [4_000, 4_000, 4_000])).toBeCloseTo(first + 2 * later, 10);
  });

  it("lands near the measured average for a typical scoring call (about $0.021)", () => {
    const typical = estimateScoreCallUsd("claude-opus-5-5", { prefixChars: 13_000, descriptionChars: 4_500, cachedPrefix: true });
    expect(typical).toBeGreaterThan(0.018);
    expect(typical).toBeLessThan(0.03);
  });

  it("clips very long descriptions the way the prompt does", () => {
    const huge = estimateScoreCallUsd("claude-opus-5-5", { prefixChars: 0, descriptionChars: 1_000_000, cachedPrefix: true });
    const max = estimateLlmCostUsd("claude-opus-5-5", {
      inputTokens: 6_000 + SCORE_ESTIMATE.jobOverheadTokens,
      outputTokens: SCORE_ESTIMATE.outputTokens,
      cacheReadTokens: SCORE_ESTIMATE.schemaTokens,
    });
    expect(huge).toBeCloseTo(max, 10);
  });

  it("estimates normalization in fractions of a cent per posting on Haiku", () => {
    expect(estimateNormalizeRunUsd("claude-haiku-5-5", Array(100).fill(4_000))).toBeLessThan(0.15);
  });
});

describe("checkRunBudget", () => {
  it("blocks only an estimate above the limit", () => {
    expect(checkRunBudget(4.45, 1)).toEqual({ estimateUsd: 4.45, limitUsd: 1 });
    expect(checkRunBudget(0.8, 1)).toBeNull();
    expect(checkRunBudget(1, 1)).toBeNull();
    expect(checkRunBudget(100, undefined)).toBeNull();
  });
});

describe("createSpendGuard", () => {
  it("stops starting calls once spent plus in-flight estimates would pass the limit", () => {
    const guard = createSpendGuard(0.05);
    expect(guard.tryStart(0.02)).toBe(true);
    expect(guard.tryStart(0.02)).toBe(true);
    // 0.04 reserved: a third call could reach 0.06.
    expect(guard.tryStart(0.02)).toBe(false);
    guard.finish(0.02, 0.01);
    // 0.01 spent + 0.02 reserved: room again.
    expect(guard.tryStart(0.02)).toBe(true);
    expect(guard.spentUsd).toBeCloseTo(0.01, 10);
  });

  it("never blocks without a limit", () => {
    const guard = createSpendGuard(undefined);
    expect(guard.tryStart(1_000)).toBe(true);
  });
});
