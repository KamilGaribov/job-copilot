import { describe, expect, it } from "vitest";
import { EVAL_PATHS } from "@config/evals";
import { createMemoryCallLogger } from "@/llm/call-log";
import { createLlmClient } from "@/llm/client";
import type { LlmProvider } from "@/llm/types";
import { job } from "../../tests/fixtures/jobs/postings";
import {
  buildExtractEvalResult,
  caseInput,
  compareCase,
  formatExtractEvalReport,
  loadExtractCases,
  runExtractEval,
  skillKey,
  skillsF1,
  type ExtractCase,
} from "./extract-eval";

describe("skills comparison", () => {
  it("treats spelling variants as the same skill", () => {
    expect(skillKey("Node.js")).toBe(skillKey("NodeJS"));
    expect(skillKey("Next.js")).toBe(skillKey("Next"));
    expect(skillKey("C#")).not.toBe(skillKey("C++"));
    expect(skillKey("JS")).toBe("js");
  });

  it("scores lists with F1", () => {
    expect(skillsF1(["React", "TypeScript"], ["react", "Typescript"])).toBe(1);
    expect(skillsF1(["React", "TypeScript", "GraphQL", "Node.js"], ["React", "TypeScript", "GraphQL"])).toBeCloseTo(6 / 7);
    expect(skillsF1(["Go"], ["Rust"])).toBe(0);
    expect(skillsF1([], [])).toBe(1);
  });
});

describe("compareCase", () => {
  const actual = job({
    title: "Senior Backend Engineer.",
    company: "lumen ledger",
    seniority: "senior",
    locationRestrictions: "US only",
    allowedRegions: ["usa", "north_america"],
    allowedCountries: ["us"],
    workingHours: { kind: "overlap", start: "09:00", end: "13:00", timeZone: "ET", overlapHours: 4 },
    salaryMin: 150000,
    mustHaveSkills: ["Golang", "PostgreSQL", "AWS"],
  });

  it("applies each field's rule", () => {
    const checks = compareCase(
      {
        title: "Senior Backend Engineer",
        company: "Lumen Ledger",
        seniority: "senior",
        locationRestrictions: true,
        timezoneConstraint: false,
        allowedRegions: ["usa"],
        allowedCountries: ["US"],
        "workingHours.overlapHours": 4,
        salaryMin: 150000,
        salaryMax: null,
        mustHaveSkills: ["Go", "PostgreSQL", "AWS"],
      },
      actual,
    );
    const byField = Object.fromEntries(checks.map((check) => [check.field, check.correct]));
    expect(byField).toEqual({
      title: true,
      company: true,
      seniority: true,
      locationRestrictions: true,
      timezoneConstraint: true,
      allowedRegions: false,
      allowedCountries: true,
      "workingHours.overlapHours": true,
      salaryMin: true,
      salaryMax: true,
      // "Golang" is not "Go": F1 2/3 is below the pass mark.
      mustHaveSkills: false,
    });
    expect(checks.find((check) => check.field === "mustHaveSkills")?.f1).toBeCloseTo(2 / 3);
  });
});

describe("hand-checked cases", () => {
  it("all parse, and each checks some fields", async () => {
    const cases = await loadExtractCases(EVAL_PATHS.extractCases);
    expect(cases).toHaveLength(10);
    expect(new Set(cases.map((testCase) => testCase.id)).size).toBe(10);
    for (const testCase of cases) {
      expect(Object.keys(testCase.expected).length).toBeGreaterThan(3);
      expect(caseInput(testCase).description).toContain("\n");
    }
  });
});

describe("runExtractEval", () => {
  const testCase: ExtractCase = {
    id: "t1",
    note: "test",
    input: { source: "manual", title: "Senior Dev", company: "Acme", location: null, postedAt: null, sourceFields: {}, description: ["Remote.", "Senior dev."] },
    expected: { seniority: "senior", remote: "full", salaryMin: null },
  };

  it("runs the normalizer and reports per field and per case", async () => {
    const answer = job({ title: "Senior Dev", company: "Acme", seniority: "senior", remote: "hybrid" });
    const provider: LlmProvider = {
      name: "fake",
      async complete() {
        return {
          servedModel: "claude-haiku-5-5",
          stopReason: "end_turn",
          refusalCategory: null,
          text: JSON.stringify(answer),
          usage: { inputTokens: 5000, outputTokens: 500, cacheReadTokens: 0, cacheWriteTokens: 0 },
        };
      },
    };
    const llm = createLlmClient({ provider, logger: createMemoryCallLogger(), routingEnv: {}, refusalFallback: false });
    const { runs, errors } = await runExtractEval(llm, [testCase, { ...testCase, id: "t2" }], { runTag: "test" });
    expect(errors).toEqual([]);
    const result = buildExtractEvalResult({ runs, errors, createdAt: "2026-12-24T10:00:00.000Z", requestedModel: "claude-haiku-5-5" });
    expect(result.overall).toEqual({ correct: 4, total: 6, accuracy: 4 / 6 });
    expect(result.fields.find((field) => field.field === "remote")).toEqual({ field: "remote", correct: 0, total: 2, accuracy: 0 });
    expect(result.perCase[0]?.mismatches).toEqual([{ field: "remote", expected: "full", actual: "hybrid" }]);
    expect(formatExtractEvalReport(result)).toContain('t1 · remote: expected "full", got "hybrid"');
  });
});
