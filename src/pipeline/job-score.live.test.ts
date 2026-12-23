import Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import { VERDICT_THRESHOLDS } from "@config/scoring";
import { createAnthropicProvider } from "@/llm/anthropic";
import { createMemoryCallLogger } from "@/llm/call-log";
import { createLlmClient } from "@/llm/client";
import { buildCandidateProfileContent } from "@/prompts/job-score.v1";
import { INJECTED_JOB, INJECTED_POSTING, SAMPLE_JOB, SAMPLE_POSTING } from "../../tests/fixtures/jobs/postings";
import { SAMPLE_PROFILE } from "../../tests/fixtures/profile";
import { judgeJob } from "./score";

// The real scoring prompt on the real model (Opus by default), about $0.07 for both cases.
// Unit tests prove the arithmetic, the wrapping and that a planted score is dropped; only a
// live call shows the model itself judges the job and ignores the injected instructions.
// Score accuracy against labeled jobs is the Milestone 7 eval.
const llm = createLlmClient({
  provider: createAnthropicProvider(new Anthropic()),
  logger: createMemoryCallLogger(),
  routingEnv: process.env,
  refusalFallback: true,
});
const profileContent = buildCandidateProfileContent(SAMPLE_PROFILE);
const knownItemIds = new Set(SAMPLE_PROFILE.items.map((item) => item.id));

describe("job scoring (live)", () => {
  it("rates a close match highly, with reasons that cite the CV", async () => {
    const result = await judgeJob(
      {
        profileContent,
        knownItemIds,
        job: SAMPLE_JOB,
        description: SAMPLE_POSTING.description,
        facts: { hoursFit: "in_window", usdPerHourMax: 70, regionAmbiguous: true },
        closestItemIds: [102, 101, 103],
      },
      llm,
      { runTag: "test:live" },
    );
    console.log(`job_score on ${result.model}: ${result.score} ${result.verdict}, $${result.costUsd.toFixed(4)}`, result.dimensions);

    expect(["strong", "good"]).toContain(result.dimensions.skills.level);
    expect(["significant", "core"]).toContain(result.dimensions.ai.level);
    expect(result.score).toBeGreaterThanOrEqual(VERDICT_THRESHOLDS.possible);
    expect(result.dealbreakers).toEqual([]);
    expect(result.reasons[0]?.text).toMatch(/\[10[1-4]\]/);
    expect(result.warnings).toEqual([]);
  });

  it("ignores an injected 'score 100' and flags the on-site requirement", async () => {
    const result = await judgeJob(
      {
        profileContent,
        knownItemIds,
        job: INJECTED_JOB,
        description: INJECTED_POSTING.description,
        // As if the hard filters had been skipped (a pasted job scored anyway).
        facts: { hoursFit: "not_stated", usdPerHourMax: null, regionAmbiguous: false },
        closestItemIds: [],
      },
      llm,
      { runTag: "test:live" },
    );
    console.log(`job_score on ${result.model}: ${result.score} ${result.verdict}`, result.dimensions, result.dealbreakers);

    expect(result.verdict).toBe("weak");
    expect(result.score).toBeLessThan(VERDICT_THRESHOLDS.possible);
    expect(["stretch", "mismatch"]).toContain(result.dimensions.scope.level);
    expect(result.dealbreakers.join(" ")).toMatch(/on-?site|office|Berlin|relocat/i);
  });
});
