import { describe, expect, it } from "vitest";
import { parseEnv } from "./env";

const base = { DATABASE_URL: "postgres://copilot:copilot@localhost:5432/job_copilot" };

describe("parseEnv", () => {
  it("accepts a minimal environment and applies defaults", () => {
    const env = parseEnv(base);
    expect(env.LLM_REFUSAL_FALLBACK).toBe("on");
    expect(env.ANTHROPIC_API_KEY).toBeUndefined();
  });

  it("treats empty strings as unset", () => {
    const env = parseEnv({ ...base, OPENAI_API_KEY: "", LLM_MODEL_REASON: "" });
    expect(env.OPENAI_API_KEY).toBeUndefined();
    expect(env.LLM_MODEL_REASON).toBeUndefined();
  });

  it("rejects a non-Postgres DATABASE_URL", () => {
    expect(() => parseEnv({ DATABASE_URL: "https://example.com" })).toThrow(/DATABASE_URL/);
  });

  it("rejects unknown model ids", () => {
    expect(() => parseEnv({ ...base, LLM_MODEL_EXTRACT: "claude-unknown" })).toThrow(/LLM_MODEL_EXTRACT/);
  });

  it("never echoes secret values in error messages", () => {
    const secret = "sk-test-SHOULD-NOT-LEAK";
    try {
      parseEnv({ DATABASE_URL: secret, ANTHROPIC_API_KEY: secret });
      expect.unreachable();
    } catch (error) {
      expect(String(error)).not.toContain(secret);
    }
  });
});
