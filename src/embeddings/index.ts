import OpenAI from "openai";
import { getDb } from "@/db/client";
import { getEnv } from "@/env";
import { createDbCallLogger } from "@/llm/call-log";
import { createEmbedder, type Embedder } from "./client";
import { createOpenAIEmbeddingProvider } from "./openai";

export type { Embedder } from "./client";

export class EmbeddingsNotConfiguredError extends Error {
  override name = "EmbeddingsNotConfiguredError";
  constructor() {
    super("OPENAI_API_KEY is not set, so embeddings cannot be computed. Add it to .env and restart.");
  }
}

let instance: Embedder | undefined;

export function getEmbedder(): Embedder {
  if (!instance) {
    const apiKey = getEnv().OPENAI_API_KEY;
    if (!apiKey) throw new EmbeddingsNotConfiguredError();
    // The SDK retries 429/5xx and connection errors with backoff.
    const openai = new OpenAI({ apiKey, maxRetries: 3 });
    instance = createEmbedder({
      provider: createOpenAIEmbeddingProvider(openai),
      logger: createDbCallLogger(getDb()),
    });
  }
  return instance;
}
