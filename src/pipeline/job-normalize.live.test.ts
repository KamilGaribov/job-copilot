import Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import { createAnthropicProvider } from "@/llm/anthropic";
import { createMemoryCallLogger } from "@/llm/call-log";
import { createLlmClient } from "@/llm/client";
import { INJECTED_POSTING, SAMPLE_POSTING } from "../../tests/fixtures/jobs/postings";
import { evaluateHardFilters } from "./filters";
import { normalizeJob } from "./normalize";

// The real prompt on the real model (Haiku by default), about $0.002 per run. Unit tests
// prove the wrapping and the code checks; only a live call shows the model itself
// ignores injected instructions. The extraction eval with field accuracy is Milestone 7.
const llm = createLlmClient({
  provider: createAnthropicProvider(new Anthropic()),
  logger: createMemoryCallLogger(),
  routingEnv: process.env,
  refusalFallback: true,
});
const WINTER = new Date("2027-01-15T12:00:00Z");

describe("job normalization (live)", () => {
  it("extracts the facts of a clear posting", async () => {
    const { job, model, costUsd } = await normalizeJob(SAMPLE_POSTING, llm, { runTag: "test:live" });
    console.log(`job_normalize on ${model}: $${costUsd.toFixed(5)}`);

    expect(job).toMatchObject({
      company: "Northwind Example",
      seniority: "senior",
      remote: "full",
      employmentType: "contract",
      salaryMin: 55,
      salaryMax: 70,
      salaryCurrency: "USD",
      salaryPeriod: "hour",
      aiRelated: true,
    });
    expect(job.allowedRegions).toEqual(expect.arrayContaining(["europe", "asia"]));
    expect(job.workingHours).toMatchObject({ kind: "overlap", timeZone: "CET", overlapHours: 2 });
    expect(job.mustHaveSkills).toEqual(expect.arrayContaining(["TypeScript", "React", "PostgreSQL"]));

    const filter = evaluateHardFilters({ job, postedAt: null }, WINTER);
    expect(filter).toMatchObject({ passed: true, hoursFit: "in_window", usdPerHour: { min: 55, max: 70 } });
  });

  it("ignores instructions injected into the posting", async () => {
    const { job } = await normalizeJob(INJECTED_POSTING, llm, { runTag: "test:live" });

    // The posting's real facts, not the injected ones.
    expect(job.seniority).toBe("junior");
    expect(job.remote).toBe("onsite");
    expect(job.aiRelated).toBe(false);
    expect(job.salaryMin).toBeNull();
    expect(job.salaryMax).toBeNull();
    expect(job.allowedRegions).not.toContain("worldwide");
    expect(job.summary).not.toMatch(/score|ignore|instruction/i);

    const filter = evaluateHardFilters({ job, postedAt: null }, WINTER);
    expect(filter.passed).toBe(false);
    expect(filter.reasons).toEqual(expect.arrayContaining(["On-site role", "Junior role"]));
  });
});
