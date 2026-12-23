import type { z } from "zod";
import type { Effort, LlmModelId, LlmTask } from "@config/models";

/** Token counts as reported by the provider. */
export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

/**
 * One request to a provider: a single HTTP call, no validation, no logging.
 * Keeping this contract small is what makes the provider swappable.
 */
export interface ProviderRequest<T> {
  model: LlmModelId;
  effort: Effort;
  maxTokens: number;
  system: string;
  /**
   * Stable text sent before userContent and marked for prompt caching, e.g. the candidate
   * profile that is the same for every job in a scoring run. Without it, the system
   * prompt (plus the output schema) is the cached prefix.
   */
  cachedContext?: string;
  userContent: string;
  /** The provider turns this into its own structured-output format. */
  schema: z.ZodType<T>;
  refusalFallback: boolean;
}

export interface ProviderResponse {
  /** The model that produced the answer; differs from the requested one after a fallback. */
  servedModel: string;
  /** Normalized across providers: "end_turn" | "max_tokens" | "refusal" | other provider values. */
  stopReason: string | null;
  refusalCategory: string | null;
  /** Concatenated text output (the structured JSON), or null when there is none. */
  text: string | null;
  usage: TokenUsage;
}

export interface LlmProvider {
  readonly name: string;
  complete<T>(request: ProviderRequest<T>): Promise<ProviderResponse>;
}

/** What application code asks for. Model, effort and token limit come from config/models.ts. */
export interface StructuredRequest<T> {
  task: LlmTask;
  promptVersion: string;
  system: string;
  /** See ProviderRequest.cachedContext. */
  cachedContext?: string;
  userContent: string;
  schema: z.ZodType<T>;
  /** Force a model for this call, e.g. from an eval run comparing models. */
  modelOverride?: string;
  runTag?: string;
  jobId?: number;
}

export interface StructuredResult<T> {
  data: T;
  requestedModel: LlmModelId;
  servedModel: string;
  usage: TokenUsage;
  costUsd: number;
  latencyMs: number;
  /** Row id in llm_calls, or null if logging failed. */
  llmCallId: number | null;
}
