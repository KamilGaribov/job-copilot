import type { EmbeddingModelId } from "@config/embeddings";

/**
 * An embedding turns text into a fixed-length vector of numbers such that texts
 * with similar meaning end up close together. We compare them with cosine similarity.
 */
export interface EmbeddingProvider {
  readonly name: string;
  readonly model: EmbeddingModelId;
  /** Embeds a batch; vectors come back in the same order as the input texts. */
  embed(texts: string[]): Promise<{ vectors: number[][]; inputTokens: number }>;
}
