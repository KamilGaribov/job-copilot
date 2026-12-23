import { describe, expect, it } from "vitest";
import { job, SAMPLE_JOB } from "../../tests/fixtures/jobs/postings";
import { jobEmbeddingInput } from "./prefilter";

describe("jobEmbeddingInput", () => {
  it("embeds the title, summary and skills, in the same shape as CV items", () => {
    expect(jobEmbeddingInput(SAMPLE_JOB)).toBe(
      [
        "Senior Full-Stack Engineer",
        SAMPLE_JOB.summary,
        "Skills: TypeScript, React, Node.js, PostgreSQL",
        "Nice to have: Next.js, OpenAI API, Anthropic API",
      ].join("\n"),
    );
  });

  it("leaves out empty lines", () => {
    expect(jobEmbeddingInput(job({ title: "Engineer", summary: " ", mustHaveSkills: [], niceToHaveSkills: [] }))).toBe("Engineer");
  });
});
