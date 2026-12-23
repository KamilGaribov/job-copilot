import type { LlmModelId } from "./models";
import type { EmbeddingModelId } from "./embeddings";

/**
 * Price table used to compute llm_calls.cost_usd.
 *
 * Prices are USD per 1M tokens, Anthropic first-party API and OpenAI list prices.
 * Re-check them against the providers' pricing pages before quoting numbers in the README.
 */
export const PRICING_AS_OF = "2026-11-26";

interface RateCard {
  inputPerMTok: number;
  outputPerMTok: number;
  cacheReadPerMTok: number;
  /** 5-minute TTL cache write (1.25x input). We only use the default TTL. */
  cacheWritePerMTok: number;
}

export interface LlmPricing extends RateCard {
  /** Some models switch to a second rate card when the whole prompt is longer than a threshold. */
  longContext?: RateCard & { thresholdPromptTokens: number };
}

/**
 * Models a server-side refusal fallback can hand a request to. We never request them
 * directly, but a fallback-served call is billed at that model's rates.
 */
export const FALLBACK_MODEL_IDS = ["claude-opus-5", "claude-opus-4-8", "claude-sonnet-5"] as const;
export type FallbackModelId = (typeof FALLBACK_MODEL_IDS)[number];
export type PricedModelId = LlmModelId | FallbackModelId;

export const LLM_PRICING: Record<PricedModelId, LlmPricing> = {
  "claude-opus-5-5": {
    inputPerMTok: 4,
    outputPerMTok: 20,
    cacheReadPerMTok: 0.2,
    cacheWritePerMTok: 5,
  },
  "claude-sonnet-5-5": {
    inputPerMTok: 2,
    outputPerMTok: 10,
    cacheReadPerMTok: 0.1,
    cacheWritePerMTok: 2.5,
  },
  "claude-haiku-5-5": {
    inputPerMTok: 0.1,
    outputPerMTok: 0.5,
    cacheReadPerMTok: 0.01,
    cacheWritePerMTok: 0.125,
    longContext: {
      thresholdPromptTokens: 100_000,
      inputPerMTok: 0.5,
      outputPerMTok: 2.5,
      cacheReadPerMTok: 0.05,
      cacheWritePerMTok: 0.625,
    },
  },
  // Fallback targets (see FALLBACK_MODEL_IDS).
  "claude-opus-5": { inputPerMTok: 5, outputPerMTok: 25, cacheReadPerMTok: 0.5, cacheWritePerMTok: 6.25 },
  "claude-opus-4-8": { inputPerMTok: 5, outputPerMTok: 25, cacheReadPerMTok: 0.5, cacheWritePerMTok: 6.25 },
  "claude-sonnet-5": { inputPerMTok: 2, outputPerMTok: 10, cacheReadPerMTok: 0.2, cacheWritePerMTok: 2.5 },
};

export function isPricedModelId(value: string): value is PricedModelId {
  return Object.hasOwn(LLM_PRICING, value);
}

export const EMBEDDING_PRICING: Record<EmbeddingModelId, { inputPerMTok: number }> = {
  "text-embedding-3-small": { inputPerMTok: 0.02 },
};

export interface LlmUsage {
  /** Uncached input tokens only (the API reports cache reads and writes separately). */
  inputTokens: number;
  /** Includes thinking tokens: reasoning is billed as output. */
  outputTokens: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
}

const PER_TOKEN = 1 / 1_000_000;

export function estimateLlmCostUsd(model: PricedModelId, usage: LlmUsage): number {
  const pricing = LLM_PRICING[model];
  const cacheRead = usage.cacheReadTokens ?? 0;
  const cacheWrite = usage.cacheWriteTokens ?? 0;
  // The long-context threshold applies to the whole prompt, cached parts included.
  const promptTokens = usage.inputTokens + cacheRead + cacheWrite;
  const card =
    pricing.longContext && promptTokens > pricing.longContext.thresholdPromptTokens
      ? pricing.longContext
      : pricing;

  return (
    (usage.inputTokens * card.inputPerMTok +
      usage.outputTokens * card.outputPerMTok +
      cacheRead * card.cacheReadPerMTok +
      cacheWrite * card.cacheWritePerMTok) *
    PER_TOKEN
  );
}

export function estimateEmbeddingCostUsd(model: EmbeddingModelId, inputTokens: number): number {
  return inputTokens * EMBEDDING_PRICING[model].inputPerMTok * PER_TOKEN;
}
