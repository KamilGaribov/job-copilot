import type Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { ProfileSchema } from "@/schemas/profile";
import { buildAnthropicParams, createAnthropicProvider, type AnthropicMessagesClient } from "./anthropic";
import type { ProviderRequest } from "./types";

const Schema = z.object({ answer: z.string() });

function baseRequest(overrides: Partial<ProviderRequest<{ answer: string }>> = {}): ProviderRequest<{ answer: string }> {
  return {
    model: "claude-haiku-5-5",
    effort: "low",
    maxTokens: 16_000,
    system: "sys",
    userContent: "user",
    schema: Schema,
    refusalFallback: true,
    ...overrides,
  };
}

describe("buildAnthropicParams", () => {
  it("sends structured output format, adaptive thinking and effort", () => {
    const params = buildAnthropicParams(baseRequest());
    expect(params).toMatchObject({
      model: "claude-haiku-5-5",
      max_tokens: 16_000,
      system: [{ type: "text", text: "sys", cache_control: { type: "ephemeral" } }],
      thinking: { type: "adaptive" },
      output_config: { effort: "low", format: { type: "json_schema" } },
    });
    expect(params.messages).toEqual([{ role: "user", content: "user" }]);
    expect(params.output_config?.format?.schema).toMatchObject({ additionalProperties: false });
  });

  it("caches the stable context block instead of the system prompt when one is given", () => {
    const params = buildAnthropicParams(baseRequest({ cachedContext: "profile" }));
    expect(params.system).toEqual([{ type: "text", text: "sys" }]);
    expect(params.messages).toEqual([
      {
        role: "user",
        content: [
          { type: "text", text: "profile", cache_control: { type: "ephemeral" } },
          { type: "text", text: "user" },
        ],
      },
    ]);
  });

  it("adds the server-side refusal fallback only for models that support it", () => {
    expect(buildAnthropicParams(baseRequest())).not.toHaveProperty("fallbacks");
    expect(buildAnthropicParams(baseRequest({ model: "claude-opus-5-5" }))).toMatchObject({
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
    });
    expect(buildAnthropicParams(baseRequest({ model: "claude-opus-5-5", refusalFallback: false }))).not.toHaveProperty(
      "fallbacks",
    );
  });

  it("can convert the real ProfileSchema to a structured-output schema", () => {
    expect(() => zodOutputFormat(ProfileSchema)).not.toThrow();
  });
});

describe("createAnthropicProvider", () => {
  it("joins text blocks, skips thinking blocks and maps usage", async () => {
    const message = {
      model: "claude-haiku-5-5",
      stop_reason: "end_turn",
      stop_details: null,
      content: [
        { type: "thinking", thinking: "", signature: "sig" },
        { type: "text", text: '{"answer":' },
        { type: "text", text: '"yes"}' },
      ],
      usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 2, cache_creation_input_tokens: null },
    };
    const client = {
      beta: { messages: { create: async () => message } },
    } as unknown as AnthropicMessagesClient;

    const result = await createAnthropicProvider(client).complete(baseRequest());
    expect(result).toEqual({
      servedModel: "claude-haiku-5-5",
      stopReason: "end_turn",
      refusalCategory: null,
      text: '{"answer":"yes"}',
      usage: { inputTokens: 10, outputTokens: 5, cacheReadTokens: 2, cacheWriteTokens: 0 },
    });
  });

  it("passes the refusal category through", async () => {
    const message: Partial<Anthropic.Beta.Messages.BetaMessage> = {
      model: "claude-opus-5-5",
      stop_reason: "refusal",
      stop_details: { type: "refusal", category: "cyber", explanation: null } as Anthropic.Beta.Messages.BetaRefusalStopDetails,
      content: [],
      usage: { input_tokens: 10, output_tokens: 0 } as Anthropic.Beta.Messages.BetaUsage,
    };
    const client = { beta: { messages: { create: async () => message } } } as unknown as AnthropicMessagesClient;
    const result = await createAnthropicProvider(client).complete(baseRequest({ model: "claude-opus-5-5" }));
    expect(result).toMatchObject({ stopReason: "refusal", refusalCategory: "cyber", text: null });
  });
});
