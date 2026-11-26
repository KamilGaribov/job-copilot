import { describe, expect, it } from "vitest";
import { estimateEmbeddingCostUsd, estimateLlmCostUsd } from "./pricing";

describe("estimateLlmCostUsd", () => {
  it("prices input and output tokens separately", () => {
    // Opus 5.5: $4 in / $20 out per 1M tokens.
    const cost = estimateLlmCostUsd("claude-opus-5-5", { inputTokens: 1_000_000, outputTokens: 100_000 });
    expect(cost).toBeCloseTo(4 + 2, 10);
  });

  it("prices cache reads and writes at their own rates", () => {
    const cost = estimateLlmCostUsd("claude-opus-5-5", {
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 1_000_000,
      cacheWriteTokens: 1_000_000,
    });
    expect(cost).toBeCloseTo(0.2 + 5, 10);
  });

  it("switches Haiku 5.5 to the long-context rate card above 100K prompt tokens", () => {
    const short = estimateLlmCostUsd("claude-haiku-5-5", { inputTokens: 100_000, outputTokens: 1_000 });
    expect(short).toBeCloseTo(100_000 * 0.1e-6 + 1_000 * 0.5e-6, 12);

    // Cached tokens count toward the threshold: 60K uncached + 50K cache read = 110K prompt.
    const long = estimateLlmCostUsd("claude-haiku-5-5", {
      inputTokens: 60_000,
      outputTokens: 1_000,
      cacheReadTokens: 50_000,
    });
    expect(long).toBeCloseTo(60_000 * 0.5e-6 + 1_000 * 2.5e-6 + 50_000 * 0.05e-6, 12);
  });

  it("shows why routing matters: one normalization call on Haiku vs Opus", () => {
    const usage = { inputTokens: 3_000, outputTokens: 1_500 };
    const haiku = estimateLlmCostUsd("claude-haiku-5-5", usage);
    const opus = estimateLlmCostUsd("claude-opus-5-5", usage);
    expect(opus / haiku).toBeCloseTo(40, 5);
  });
});

describe("estimateEmbeddingCostUsd", () => {
  it("prices embedding input tokens", () => {
    expect(estimateEmbeddingCostUsd("text-embedding-3-small", 1_000_000)).toBeCloseTo(0.02, 10);
  });
});
