import { describe, expect, it } from "vitest";
import { EMBEDDING_DIMENSIONS } from "@config/embeddings";
import { createMemoryCallLogger } from "@/llm/call-log";
import { createEmbedder, EMBEDDING_BATCH_SIZE } from "./client";
import { createOpenAIEmbeddingProvider, type OpenAIEmbeddingsClient } from "./openai";
import type { EmbeddingProvider } from "./types";

function fakeProvider(dimensions = EMBEDDING_DIMENSIONS) {
  const batches: string[][] = [];
  const provider: EmbeddingProvider = {
    name: "fake",
    model: "text-embedding-3-small",
    async embed(texts) {
      batches.push(texts);
      return {
        vectors: texts.map((_, i) => Array.from({ length: dimensions }, () => i)),
        inputTokens: texts.length * 10,
      };
    },
  };
  return { provider, batches };
}

describe("createEmbedder", () => {
  it("splits large inputs into batches and keeps the order", async () => {
    const { provider, batches } = fakeProvider();
    const logger = createMemoryCallLogger();
    const texts = Array.from({ length: EMBEDDING_BATCH_SIZE * 2 + 5 }, (_, i) => `text ${i}`);

    const vectors = await createEmbedder({ provider, logger }).embedTexts(texts);

    expect(batches.map((b) => b.length)).toEqual([EMBEDDING_BATCH_SIZE, EMBEDDING_BATCH_SIZE, 5]);
    expect(vectors).toHaveLength(texts.length);
    expect(logger.entries).toHaveLength(3);
    expect(logger.entries[0]).toMatchObject({ purpose: "embedding", outputTokens: 0, success: true });
    // 1000 tokens × $0.02/M
    expect(logger.entries[0]?.costUsd).toBeCloseTo(0.00002, 12);
  });

  it("rejects vectors with the wrong dimension and logs the failure", async () => {
    const { provider } = fakeProvider(512);
    const logger = createMemoryCallLogger();
    await expect(createEmbedder({ provider, logger }).embedTexts(["a"])).rejects.toThrow(/1536 dimensions/);
    expect(logger.entries[0]).toMatchObject({ success: false });
  });
});

describe("createOpenAIEmbeddingProvider", () => {
  it("requests the configured model and dimension, and sorts results by index", async () => {
    let body: unknown;
    const client = {
      embeddings: {
        create: async (params: unknown) => {
          body = params;
          return {
            data: [
              { index: 1, embedding: [2] },
              { index: 0, embedding: [1] },
            ],
            usage: { prompt_tokens: 7, total_tokens: 7 },
          };
        },
      },
    } as unknown as OpenAIEmbeddingsClient;

    const result = await createOpenAIEmbeddingProvider(client).embed(["a", "b"]);
    expect(body).toMatchObject({ model: "text-embedding-3-small", dimensions: EMBEDDING_DIMENSIONS, input: ["a", "b"] });
    expect(result).toEqual({ vectors: [[1], [2]], inputTokens: 7 });
  });
});
