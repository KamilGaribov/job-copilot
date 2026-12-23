import { describe, expect, it } from "vitest";
import { z } from "zod";
import { createMemoryCallLogger, type CallLogger } from "./call-log";
import { createLlmClient, readStructuredOutput } from "./client";
import { LlmRefusalError, LlmSchemaError, LlmTruncatedError, LlmUnexpectedStopError } from "./errors";
import type { LlmProvider, ProviderRequest, ProviderResponse } from "./types";

const Schema = z.object({ answer: z.string(), confidence: z.number().min(0).max(1) });

const usage = { inputTokens: 1_000, outputTokens: 500, cacheReadTokens: 0, cacheWriteTokens: 0 };

function response(overrides: Partial<ProviderResponse> = {}): ProviderResponse {
  return {
    servedModel: "claude-haiku-5-5",
    stopReason: "end_turn",
    refusalCategory: null,
    text: JSON.stringify({ answer: "yes", confidence: 0.9 }),
    usage,
    ...overrides,
  };
}

function fakeProvider(result: ProviderResponse | Error) {
  const requests: Array<ProviderRequest<unknown>> = [];
  const provider: LlmProvider = {
    name: "fake",
    async complete(request) {
      requests.push(request);
      if (result instanceof Error) throw result;
      return result;
    },
  };
  return { provider, requests };
}

function setup(result: ProviderResponse | Error, options: { logger?: CallLogger; env?: Record<string, string> } = {}) {
  const { provider, requests } = fakeProvider(result);
  const memory = createMemoryCallLogger();
  let clock = 0;
  const llm = createLlmClient({
    provider,
    logger: options.logger ?? memory,
    routingEnv: options.env ?? {},
    refusalFallback: true,
    now: () => (clock += 250),
  });
  return { llm, requests, entries: memory.entries };
}

const request = {
  task: "profile_extract" as const,
  promptVersion: "test.v1",
  system: "system prompt",
  userContent: "SECRET CV TEXT",
  schema: Schema,
};

describe("createLlmClient", () => {
  it("routes the task, validates the output and logs cost and latency", async () => {
    const { llm, requests, entries } = setup(response());
    const result = await llm.generateStructured(request);

    expect(result.data).toEqual({ answer: "yes", confidence: 0.9 });
    expect(requests[0]).toMatchObject({ model: "claude-haiku-5-5", effort: "low", refusalFallback: true });
    // Haiku 5.5: 1000 × $0.10/M + 500 × $0.50/M
    expect(result.costUsd).toBeCloseTo(0.00035, 10);
    expect(result.llmCallId).toBe(1);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      purpose: "profile_extract",
      provider: "fake",
      model: "claude-haiku-5-5",
      requestedModel: "claude-haiku-5-5",
      promptVersion: "test.v1",
      inputTokens: 1_000,
      outputTokens: 500,
      latencyMs: 250,
      success: true,
      stopReason: "end_turn",
      error: null,
    });
  });

  it("logs the model that served the call and prices it at that model's rate", async () => {
    const { llm, entries } = setup(response({ servedModel: "claude-opus-5" }), {
      env: { LLM_MODEL_EXTRACT: "claude-opus-5-5" },
    });
    const result = await llm.generateStructured(request);
    expect(entries[0]).toMatchObject({ model: "claude-opus-5", requestedModel: "claude-opus-5-5" });
    // Opus 5 (fallback target): 1000 × $5/M + 500 × $25/M
    expect(result.costUsd).toBeCloseTo(0.0175, 10);
  });

  it("uses an explicit model override, e.g. from an eval run", async () => {
    const { llm, requests } = setup(response());
    await llm.generateStructured({ ...request, modelOverride: "claude-sonnet-5-5" });
    expect(requests[0]?.model).toBe("claude-sonnet-5-5");
  });

  it("throws a typed error on refusal and still logs the billed tokens", async () => {
    const { llm, entries } = setup(response({ stopReason: "refusal", refusalCategory: "cyber", text: null }));
    await expect(llm.generateStructured(request)).rejects.toBeInstanceOf(LlmRefusalError);
    expect(entries[0]).toMatchObject({ success: false, stopReason: "refusal", inputTokens: 1_000 });
    expect(entries[0]?.error).toContain("LlmRefusalError");
  });

  it("logs provider errors (e.g. network) without tokens", async () => {
    const { llm, entries } = setup(new Error("connection reset"));
    await expect(llm.generateStructured(request)).rejects.toThrow("connection reset");
    expect(entries[0]).toMatchObject({ success: false, inputTokens: 0, stopReason: null, error: "Error: connection reset" });
  });

  it("never writes prompt text into the log", async () => {
    const { llm, entries } = setup(response({ text: "not json" }));
    await expect(llm.generateStructured(request)).rejects.toBeInstanceOf(LlmSchemaError);
    expect(JSON.stringify(entries)).not.toContain("SECRET CV TEXT");
  });

  it("returns the answer even if writing the log row fails", async () => {
    const failing: CallLogger = { record: async () => Promise.reject(new Error("db down")) };
    const original = console.error;
    console.error = () => {};
    try {
      const { llm } = setup(response(), { logger: failing });
      const result = await llm.generateStructured(request);
      expect(result.data.answer).toBe("yes");
      expect(result.llmCallId).toBeNull();
    } finally {
      console.error = original;
    }
  });
});

describe("readStructuredOutput", () => {
  it("checks stop_reason before reading content", () => {
    // Truncated JSON would be a JSON error; the real cause is max_tokens.
    expect(() => readStructuredOutput(response({ stopReason: "max_tokens", text: '{"answer": "ye' }), Schema)).toThrow(
      LlmTruncatedError,
    );
    expect(() => readStructuredOutput(response({ stopReason: "pause_turn" }), Schema)).toThrow(LlmUnexpectedStopError);
  });

  it("enforces constraints JSON Schema could not, like number ranges", () => {
    const text = JSON.stringify({ answer: "yes", confidence: 1.5 });
    expect(() => readStructuredOutput(response({ text }), Schema)).toThrow(/confidence/);
  });

  it("rejects empty and non-JSON output", () => {
    expect(() => readStructuredOutput(response({ text: null }), Schema)).toThrow(LlmSchemaError);
    expect(() => readStructuredOutput(response({ text: "Sure! Here is" }), Schema)).toThrow(/not valid JSON/);
  });
});
