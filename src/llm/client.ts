import { resolveTaskModel } from "@config/models";
import { estimateLlmCostUsd, isPricedModelId } from "@config/pricing";
import type { z } from "zod";
import { recordSafely, type CallLogger } from "./call-log";
import {
  describeError,
  LlmRefusalError,
  LlmSchemaError,
  LlmTruncatedError,
  LlmUnexpectedStopError,
} from "./errors";
import type { LlmProvider, ProviderResponse, StructuredRequest, StructuredResult, TokenUsage } from "./types";

export interface LlmClient {
  generateStructured<T>(request: StructuredRequest<T>): Promise<StructuredResult<T>>;
}

interface LlmClientDeps {
  provider: LlmProvider;
  logger: CallLogger;
  /** Env vars used for model routing (LLM_MODEL_*). */
  routingEnv: Readonly<Record<string, string | undefined>>;
  refusalFallback: boolean;
  now?: () => number;
}

const ZERO_USAGE: TokenUsage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };

/**
 * Turn a provider response into validated data, or throw a typed error.
 *
 * Order matters: check stop_reason before reading content. A refusal has no
 * usable output, and a max_tokens stop means the JSON is cut off; parsing either
 * would give a confusing JSON error instead of the real cause.
 */
export function readStructuredOutput<T>(response: ProviderResponse, schema: z.ZodType<T>): T {
  switch (response.stopReason) {
    case "end_turn":
      break;
    case "refusal":
      throw new LlmRefusalError(response.refusalCategory);
    case "max_tokens":
      throw new LlmTruncatedError();
    default:
      throw new LlmUnexpectedStopError(response.stopReason);
  }

  if (!response.text) throw new LlmSchemaError(["empty output"]);

  let json: unknown;
  try {
    json = JSON.parse(response.text);
  } catch {
    throw new LlmSchemaError(["output is not valid JSON"]);
  }

  // Structured outputs guarantee the JSON shape; Zod also enforces what JSON Schema
  // cannot express there (number ranges, string lengths, refinements).
  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    throw new LlmSchemaError(
      parsed.error.issues.map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`),
    );
  }
  return parsed.data;
}

/**
 * The single entry point for LLM calls: routing, the provider call, validation,
 * cost and the llm_calls log row.
 *
 * Transient HTTP failures (429, 5xx, connection errors) are retried with exponential
 * backoff inside the provider SDK (configured in llm/index.ts), so one logical call
 * here produces one llm_calls row, whose latency includes any retries.
 */
export function createLlmClient(deps: LlmClientDeps): LlmClient {
  const now = deps.now ?? (() => performance.now());

  return {
    async generateStructured<T>(request: StructuredRequest<T>): Promise<StructuredResult<T>> {
      const route = resolveTaskModel(request.task, deps.routingEnv, request.modelOverride);
      const started = now();

      let response: ProviderResponse | undefined;
      let outcome: { ok: true; data: T } | { ok: false; error: unknown };
      try {
        response = await deps.provider.complete({
          model: route.model,
          effort: route.effort,
          maxTokens: route.maxTokens,
          system: request.system,
          cachedContext: request.cachedContext,
          userContent: request.userContent,
          schema: request.schema,
          refusalFallback: deps.refusalFallback,
        });
        outcome = { ok: true, data: readStructuredOutput(response, request.schema) };
      } catch (error) {
        outcome = { ok: false, error };
      }

      const latencyMs = Math.round(now() - started);
      const usage = response?.usage ?? ZERO_USAGE;
      const servedModel = response?.servedModel ?? route.model;
      // Price by the model that served the call; unknown fallback targets fall back to the requested model's price.
      const pricedAs = isPricedModelId(servedModel) ? servedModel : route.model;
      const costUsd = estimateLlmCostUsd(pricedAs, usage);

      const llmCallId = await recordSafely(deps.logger, {
        purpose: request.task,
        provider: deps.provider.name,
        model: servedModel,
        requestedModel: route.model,
        promptVersion: request.promptVersion,
        ...usage,
        costUsd,
        latencyMs,
        success: outcome.ok,
        stopReason: response?.stopReason ?? null,
        error: outcome.ok ? null : describeError(outcome.error),
        runTag: request.runTag ?? null,
        jobId: request.jobId ?? null,
      });

      if (!outcome.ok) throw outcome.error;
      return {
        data: outcome.data,
        requestedModel: route.model,
        servedModel,
        usage,
        costUsd,
        latencyMs,
        llmCallId,
      };
    },
  };
}
