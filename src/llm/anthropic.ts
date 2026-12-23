import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { MODEL_CAPABILITIES } from "@config/models";
import type { LlmProvider, ProviderRequest, ProviderResponse } from "./types";

const SERVER_SIDE_FALLBACK_BETA = "server-side-fallback-2026-07-01";

/** The subset of the SDK client we use; lets tests pass a fake. */
export type AnthropicMessagesClient = Pick<Anthropic, "beta">;

export function buildAnthropicParams<T>(
  request: ProviderRequest<T>,
): Anthropic.Beta.Messages.MessageCreateParamsNonStreaming {
  // zodOutputFormat converts the Zod schema to the JSON Schema subset that
  // structured outputs accept (unsupported constraints move into descriptions).
  // We call create(), not parse(), so we can check stop_reason before parsing.
  const format = zodOutputFormat(request.schema);
  const useFallback = request.refusalFallback && MODEL_CAPABILITIES[request.model].serverSideFallback;

  return {
    model: request.model,
    max_tokens: request.maxTokens,
    system: request.system,
    messages: [{ role: "user", content: request.userContent }],
    // Thinking is adaptive on current models; effort is the dial for how much.
    thinking: { type: "adaptive" },
    output_config: {
      effort: request.effort,
      format: { type: "json_schema", schema: format.schema },
    },
    // If a safety classifier declines, re-run on the server's default fallback model
    // inside the same call instead of failing. The served model is logged.
    ...(useFallback ? { betas: [SERVER_SIDE_FALLBACK_BETA], fallbacks: "default" as const } : {}),
  };
}

export function createAnthropicProvider(client: AnthropicMessagesClient): LlmProvider {
  return {
    name: "anthropic",
    async complete<T>(request: ProviderRequest<T>): Promise<ProviderResponse> {
      const message = await client.beta.messages.create(buildAnthropicParams(request));

      // Content can also hold thinking and fallback blocks; the JSON is in the text blocks.
      const text = message.content
        .flatMap((block) => (block.type === "text" ? [block.text] : []))
        .join("");

      return {
        servedModel: message.model,
        stopReason: message.stop_reason,
        refusalCategory: message.stop_details?.category ?? null,
        text: text.length > 0 ? text : null,
        usage: {
          inputTokens: message.usage.input_tokens,
          outputTokens: message.usage.output_tokens,
          cacheReadTokens: message.usage.cache_read_input_tokens ?? 0,
          cacheWriteTokens: message.usage.cache_creation_input_tokens ?? 0,
        },
      };
    },
  };
}
