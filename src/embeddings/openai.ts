import type OpenAI from "openai";
import { EMBEDDING_DIMENSIONS, EMBEDDING_MODEL } from "@config/embeddings";
import type { EmbeddingProvider } from "./types";

/** The subset of the SDK client we use; lets tests pass a fake. */
export type OpenAIEmbeddingsClient = Pick<OpenAI, "embeddings">;

export function createOpenAIEmbeddingProvider(client: OpenAIEmbeddingsClient): EmbeddingProvider {
  return {
    name: "openai",
    model: EMBEDDING_MODEL,
    async embed(texts) {
      const response = await client.embeddings.create({
        model: EMBEDDING_MODEL,
        input: texts,
        // Explicit, so a future default change can't silently break the vector(1536) columns.
        dimensions: EMBEDDING_DIMENSIONS,
        encoding_format: "float",
      });
      // The API returns an index per item; sort rather than trust the array order.
      const vectors = [...response.data].sort((a, b) => a.index - b.index).map((item) => item.embedding);
      return { vectors, inputTokens: response.usage.prompt_tokens };
    },
  };
}
