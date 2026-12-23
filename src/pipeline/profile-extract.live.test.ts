import { readFileSync } from "node:fs";
import Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import { createAnthropicProvider } from "@/llm/anthropic";
import { createMemoryCallLogger } from "@/llm/call-log";
import { createLlmClient } from "@/llm/client";
import { extractPdfText } from "@/pdf/extract-text";
import {
  buildProfileExtractUserContent,
  PROFILE_EXTRACT_PROMPT_VERSION,
  PROFILE_EXTRACT_SYSTEM,
} from "@/prompts/profile-extract.v1";
import { ProfileSchema } from "@/schemas/profile";

// Smoke check of the real prompt + model on the fictional fixture CV (~$0.001 per run).
// The full extraction eval with field-level accuracy comes in Milestone 7.
describe("profile extraction (live)", () => {
  it("extracts the fixture CV faithfully", async () => {
    const logger = createMemoryCallLogger();
    const llm = createLlmClient({
      provider: createAnthropicProvider(new Anthropic()),
      logger,
      routingEnv: process.env,
      refusalFallback: true,
    });
    const { text } = await extractPdfText(new Uint8Array(readFileSync("tests/fixtures/pdf/sample-cv.pdf")));

    const { data, servedModel, costUsd } = await llm.generateStructured({
      task: "profile_extract",
      promptVersion: PROFILE_EXTRACT_PROMPT_VERSION,
      system: PROFILE_EXTRACT_SYSTEM,
      userContent: buildProfileExtractUserContent(text),
      schema: ProfileSchema,
      runTag: "test:live",
    });
    console.log(`profile_extract on ${servedModel}: $${costUsd.toFixed(5)}`);

    expect(data.achievements.length).toBeGreaterThanOrEqual(7);
    const allText = data.achievements.map((a) => a.text).join("\n");
    // Numbers must survive exactly; cover letters will quote them.
    for (const fact of ["12,000", "500+", "900 ms", "250 ms", "30%", "2 million"]) {
      expect(allText).toContain(fact);
    }
    expect(data.aiSkills).toEqual(expect.arrayContaining(["RAG"]));
    expect(data.coreSkills).not.toContain("RAG");
    expect(data.coreSkills).toEqual(expect.arrayContaining(["TypeScript", "PostgreSQL"]));
    // The CV states 6 years, which the prompt says to prefer over date arithmetic.
    expect(data.yearsExperience).toBe(6);
    expect(logger.entries[0]).toMatchObject({ success: true, stopReason: "end_turn" });
  });
});
