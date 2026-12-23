import { EMBEDDING_DIMENSIONS } from "@config/embeddings";
import { estimateEmbeddingCostUsd } from "@config/pricing";
import { recordSafely, type CallLogger } from "@/llm/call-log";
import { describeError } from "@/llm/errors";
import type { EmbeddingProvider } from "./types";

/** OpenAI accepts up to 2048 inputs per request; smaller batches keep each request well under token limits. */
export const EMBEDDING_BATCH_SIZE = 100;

export interface Embedder {
  embedTexts(texts: string[], options?: { runTag?: string; jobId?: number }): Promise<number[][]>;
}

interface EmbedderDeps {
  provider: EmbeddingProvider;
  logger: CallLogger;
  now?: () => number;
}

/** Embedding calls go through the same llm_calls log as LLM calls, with purpose "embedding". */
export function createEmbedder(deps: EmbedderDeps): Embedder {
  const now = deps.now ?? (() => performance.now());

  return {
    async embedTexts(texts, options = {}) {
      const vectors: number[][] = [];

      for (let start = 0; start < texts.length; start += EMBEDDING_BATCH_SIZE) {
        const batch = texts.slice(start, start + EMBEDDING_BATCH_SIZE);
        const started = now();
        let result: { vectors: number[][]; inputTokens: number } | undefined;
        let failure: unknown;

        try {
          result = await deps.provider.embed(batch);
          if (result.vectors.length !== batch.length) {
            throw new Error(`Expected ${batch.length} vectors, got ${result.vectors.length}`);
          }
          // A wrong dimension would fail at insert time with a less clear error.
          const wrong = result.vectors.find((vector) => vector.length !== EMBEDDING_DIMENSIONS);
          if (wrong) throw new Error(`Expected ${EMBEDDING_DIMENSIONS} dimensions, got ${wrong.length}`);
        } catch (error) {
          failure = error;
        }

        const inputTokens = result?.inputTokens ?? 0;
        await recordSafely(deps.logger, {
          purpose: "embedding",
          provider: deps.provider.name,
          model: deps.provider.model,
          requestedModel: deps.provider.model,
          promptVersion: null,
          inputTokens,
          outputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          costUsd: estimateEmbeddingCostUsd(deps.provider.model, inputTokens),
          latencyMs: Math.round(now() - started),
          success: failure === undefined,
          stopReason: null,
          error: failure === undefined ? null : describeError(failure),
          runTag: options.runTag ?? null,
          jobId: options.jobId ?? null,
        });

        if (failure !== undefined || !result) throw failure;
        vectors.push(...result.vectors);
      }

      return vectors;
    },
  };
}
