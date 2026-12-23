import Anthropic from "@anthropic-ai/sdk";
import { getDb } from "@/db/client";
import { getEnv } from "@/env";
import { createAnthropicProvider } from "./anthropic";
import { createDbCallLogger } from "./call-log";
import { createLlmClient, type LlmClient } from "./client";

export type { LlmClient } from "./client";
export * from "./errors";

let instance: LlmClient | undefined;

/** App-wide LLM client: Anthropic provider + llm_calls logging in Postgres. */
export function getLlm(): LlmClient {
  if (!instance) {
    const env = getEnv();
    const anthropic = new Anthropic({
      // undefined lets the SDK fall back to its own credential lookup (e.g. `ant auth login`).
      apiKey: env.ANTHROPIC_API_KEY,
      // The SDK retries 408/409/429/5xx and connection errors with exponential backoff
      // and honours retry-after headers. Default is 2; one more helps with batch runs.
      maxRetries: 3,
    });
    instance = createLlmClient({
      provider: createAnthropicProvider(anthropic),
      logger: createDbCallLogger(getDb()),
      routingEnv: env,
      refusalFallback: env.LLM_REFUSAL_FALLBACK === "on",
    });
  }
  return instance;
}
