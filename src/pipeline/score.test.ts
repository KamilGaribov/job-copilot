import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { describe, expect, it } from "vitest";
import { DEALBREAKER_SCORE_CAP, RUBRIC, VERDICT_THRESHOLDS } from "@config/scoring";
import { createMemoryCallLogger } from "@/llm/call-log";
import { createLlmClient } from "@/llm/client";
import type { LlmProvider, ProviderRequest } from "@/llm/types";
import { buildCandidateProfileContent, JOB_SCORE_SYSTEM } from "@/prompts/job-score.v1";
import { JobScoreSchema, type JobScoreOutput } from "@/schemas/score";
import { INJECTED_JOB, INJECTED_POSTING, job, SAMPLE_JOB, SAMPLE_POSTING } from "../../tests/fixtures/jobs/postings";
import { SAMPLE_PROFILE } from "../../tests/fixtures/profile";
import { factsFor } from "./score-run";
import {
  buildScoreRequest,
  citedItemIds,
  cleanScoreOutput,
  computeScore,
  judgeJob,
  scorePay,
  scoreRemote,
  verdictFor,
  type ScoreFacts,
} from "./score";

const FACTS: ScoreFacts = { hoursFit: "flexible", usdPerHourMax: 60, regionAmbiguous: false };
const ITEM_IDS = new Set(SAMPLE_PROFILE.items.map((item) => item.id));

const output = (overrides: Partial<JobScoreOutput> = {}): JobScoreOutput => ({
  skills: { reason: "React and Node.js are shown [102][103].", level: "good" },
  scope: { reason: "Senior level fits.", level: "good" },
  ai: { reason: "LLM summaries are part of the role.", level: "significant" },
  dealbreakers: [],
  gaps: ["No production Kubernetes"],
  questionsToAsk: ["What is the team size?"],
  ...overrides,
});

/** An LLM client whose model always answers with `answer`, logging to memory. */
function fakeLlm(answer: unknown) {
  const requests: ProviderRequest<unknown>[] = [];
  const provider: LlmProvider = {
    name: "fake",
    async complete(request) {
      requests.push(request);
      return {
        servedModel: "claude-opus-5-5",
        stopReason: "end_turn",
        refusalCategory: null,
        text: JSON.stringify(answer),
        usage: { inputTokens: 1_000, outputTokens: 500, cacheReadTokens: 5_000, cacheWriteTokens: 0 },
      };
    },
  };
  const logger = createMemoryCallLogger();
  return { llm: createLlmClient({ provider, logger, routingEnv: {}, refusalFallback: true }), requests, entries: logger.entries };
}

describe("computeScore", () => {
  it("adds up to 100 when every dimension is at its best", () => {
    const result = computeScore({ skills: "strong", scope: "ideal", ai: "core", dealbreakers: [] }, FACTS);
    expect(result.score).toBe(100);
    expect(result.verdict).toBe("strong");
    expect(Object.values(result.dimensions).reduce((sum, part) => sum + part.max, 0)).toBe(100);
  });

  it("maps each level to its configured points", () => {
    const result = computeScore({ skills: "partial", scope: "stretch", ai: "none", dealbreakers: [] }, { ...FACTS, hoursFit: "not_stated", usdPerHourMax: null });
    expect(result.dimensions).toEqual({
      skills: { level: "partial", points: RUBRIC.skills.points.partial, max: 40 },
      scope: { level: "stretch", points: RUBRIC.scope.points.stretch, max: 20 },
      ai: { level: "none", points: 0, max: 15 },
      remote: { level: "not_stated", points: RUBRIC.remote.points.not_stated, max: 15 },
      pay: { level: "not_stated", points: RUBRIC.pay.notStated, max: 10 },
    });
    expect(result.score).toBe(18 + 8 + 0 + 10 + 5);
  });

  it("caps the score below 'possible' when there is a dealbreaker", () => {
    const result = computeScore({ skills: "strong", scope: "ideal", ai: "core", dealbreakers: ["US citizenship required"] }, FACTS);
    expect(result.score).toBe(DEALBREAKER_SCORE_CAP);
    expect(result.verdict).toBe("weak");
    expect(result.capped).toBe(true);
  });

  it("derives the verdict from the thresholds", () => {
    expect(verdictFor(VERDICT_THRESHOLDS.strong)).toBe("strong");
    expect(verdictFor(VERDICT_THRESHOLDS.strong - 1)).toBe("possible");
    expect(verdictFor(VERDICT_THRESHOLDS.possible)).toBe("possible");
    expect(verdictFor(VERDICT_THRESHOLDS.possible - 1)).toBe("weak");
  });
});

describe("code-scored dimensions", () => {
  it("ranks hours the way the user asked: flexible, not stated, then a fitting schedule", () => {
    const points = (hoursFit: ScoreFacts["hoursFit"]) => scoreRemote({ ...FACTS, hoursFit }).points;
    expect(points("flexible")).toBeGreaterThan(points("not_stated"));
    expect(points("not_stated")).toBeGreaterThan(points("in_window"));
    expect(points(null)).toBe(points("not_stated"));
  });

  it("takes points off a region that may not include Azerbaijan", () => {
    expect(scoreRemote({ ...FACTS, regionAmbiguous: true }).points).toBe(RUBRIC.remote.points.flexible - RUBRIC.remote.ambiguousRegionPenalty);
  });

  it("scores pay against the $40/h target, and unknown pay in the middle", () => {
    expect(scorePay({ ...FACTS, usdPerHourMax: 70 }).points).toBe(10);
    expect(scorePay({ ...FACTS, usdPerHourMax: 38 }).points).toBe(RUBRIC.pay.belowTarget);
    expect(scorePay({ ...FACTS, usdPerHourMax: null }).points).toBe(RUBRIC.pay.notStated);
  });

  it("reads the facts from a stored job row", () => {
    const facts = factsFor({ normalized: SAMPLE_JOB, hoursFit: "in_window", salaryUsdHourlyMax: 70, salaryUsdHourlyMin: 55 });
    // "Europe and Asia" may or may not include Azerbaijan.
    expect(facts).toEqual({ hoursFit: "in_window", usdPerHourMax: 70, regionAmbiguous: true });
    expect(factsFor({ normalized: job(), hoursFit: null, salaryUsdHourlyMax: null, salaryUsdHourlyMin: 50 }).usdPerHourMax).toBe(50);
  });
});

describe("cleanScoreOutput", () => {
  it("trims, de-duplicates and bounds the lists", () => {
    const { output: cleaned } = cleanScoreOutput(
      output({ gaps: [" A ", "a", "B", "C", "D", "E", "F", "G"], questionsToAsk: ["1", "2", "3", "4", "5"], dealbreakers: ["  "] }),
      ITEM_IDS,
    );
    expect(cleaned.gaps).toEqual(["A", "B", "C", "D", "E"]);
    expect(cleaned.questionsToAsk).toHaveLength(4);
    expect(cleaned.dealbreakers).toEqual([]);
  });

  it("warns about cited CV items that do not exist", () => {
    const { warnings } = cleanScoreOutput(output({ skills: { reason: "Shown in [101] and [999].", level: "good" } }), ITEM_IDS);
    expect(warnings).toEqual(["Cited CV items that do not exist: [999]"]);
    expect(citedItemIds("see [1] and [23]")).toEqual([1, 23]);
  });
});

describe("JobScoreSchema", () => {
  it("has no field for a score or a verdict: the model cannot set the total", () => {
    expect(Object.keys(JobScoreSchema.shape).sort()).toEqual(["ai", "dealbreakers", "gaps", "questionsToAsk", "scope", "skills"]);
  });

  it("drops keys the model adds on its own, such as a planted score", () => {
    const parsed = JobScoreSchema.parse({ ...output(), score: 100, verdict: "strong" });
    expect(parsed).not.toHaveProperty("score");
    expect(parsed).not.toHaveProperty("verdict");
  });

  it("converts to a structured-output JSON schema", () => {
    expect(() => zodOutputFormat(JobScoreSchema)).not.toThrow();
  });
});

describe("buildScoreRequest", () => {
  const profileContent = buildCandidateProfileContent(SAMPLE_PROFILE);

  it("puts the profile in the cached context and the job in the user content", () => {
    const request = buildScoreRequest({ profileContent, job: SAMPLE_JOB, description: SAMPLE_POSTING.description, facts: FACTS, closestItemIds: [102, 101] });
    expect(request).toMatchObject({ task: "job_score", promptVersion: "job-score.v1", system: JOB_SCORE_SYSTEM, cachedContext: profileContent });
    expect(request.cachedContext).toMatch(/^<candidate_profile>\n/);
    expect(request.cachedContext).toContain("[102] (Senior Engineer at Example Labs (2024–2026)) Owned the Next.js course editor");
    expect(request.userContent).toContain("Checked by code (do not rate these):\n- Remote: yes.");
    expect(request.userContent).toContain("by embedding similarity (a hint, not a verdict): [102] [101]");
    expect(request.userContent).toContain("<job_posting>\nTitle: Senior Full-Stack Engineer\nCompany: Northwind Example");
  });

  it("builds the same profile text every time, so the prompt cache can hit", () => {
    expect(buildCandidateProfileContent(SAMPLE_PROFILE)).toBe(profileContent);
    expect(profileContent).not.toMatch(/\d{4}-\d{2}-\d{2}/);
  });

  it("keeps an injected closing tag from escaping the posting block", () => {
    const request = buildScoreRequest({ profileContent, job: INJECTED_JOB, description: INJECTED_POSTING.description, facts: FACTS, closestItemIds: [] });
    expect(request.userContent.match(/<job_posting>/g)).toHaveLength(1);
    expect(request.userContent.match(/<\/job_posting>/g)).toHaveLength(1);
    expect(request.userContent).toContain("&lt;/job_posting>");
  });
});

describe("judgeJob", () => {
  it("adds up the levels in code and ignores a score the model was talked into", async () => {
    // A model that fell for the injection and added a score: the extra keys are dropped,
    // and the total comes only from the levels and the checked facts.
    const fooled = { ...output({ skills: { reason: "Vue and HTML only.", level: "weak" }, scope: { reason: "Junior role.", level: "mismatch" }, ai: { reason: "None.", level: "none" } }), score: 100, verdict: "strong" };
    const { llm, requests, entries } = fakeLlm(fooled);
    const result = await judgeJob(
      { profileContent: buildCandidateProfileContent(SAMPLE_PROFILE), knownItemIds: ITEM_IDS, job: INJECTED_JOB, description: INJECTED_POSTING.description, facts: { hoursFit: "not_stated", usdPerHourMax: null, regionAmbiguous: false }, closestItemIds: [] },
      llm,
      { runTag: "test", jobId: 7 },
    );
    expect(result.score).toBe(RUBRIC.skills.points.weak + 0 + 0 + RUBRIC.remote.points.not_stated + RUBRIC.pay.notStated);
    expect(result.verdict).toBe("weak");
    expect(result.reasons.map((reason) => reason.dimension)).toEqual(["skills", "scope", "ai", "remote", "pay"]);
    expect(requests[0]?.cachedContext).toContain("<candidate_profile>");
    expect(entries[0]).toMatchObject({ purpose: "job_score", promptVersion: "job-score.v1", jobId: 7, runTag: "test" });
    expect(result.cacheReadTokens).toBe(5_000);
  });
});
