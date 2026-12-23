import { describe, expect, it } from "vitest";
import { loadSourceFixture } from "../../tests/fixtures/sources/load";
import { ashbyUrl, parseAshbyBoard } from "./ashby";

const company = { name: "Demo", ats: "ashby", token: "demo" } as const;

describe("parseAshbyBoard", () => {
  const result = parseAshbyBoard(loadSourceFixture("ashby-board"), company);

  it("maps a remote posting with compensation and secondary locations", () => {
    expect(result.jobs[0]).toMatchObject({
      source: "ashby",
      externalId: "0b1e8c3a-1111-4a2b-9c3d-123456789abc",
      url: "https://jobs.ashbyhq.com/Demo/0b1e8c3a-1111-4a2b-9c3d-123456789abc",
      title: "Senior Product Engineer",
      company: "Demo",
      // Repeated locations appear once.
      location: "Remote (EMEA); Europe",
      postedAt: new Date("2026-12-15T12:00:00.000Z"),
      description: "Build product features end to end.\n\nYou will own Next.js and Node services.",
      sourceFields: {
        "Workplace type": "Remote",
        Remote: "yes",
        "Employment type": "FullTime",
        Department: "Engineering / Growth",
        Compensation: "€80K – €110K • Offers Equity",
      },
    });
  });

  it("skips unlisted postings without counting them as invalid", () => {
    expect(result.jobs.map((job) => job.title)).toEqual(["Senior Product Engineer", "AI Engineer"]);
    expect(result.invalid).toEqual([]);
  });

  it("converts HTML when there is no plain text, and tolerates a bad date", () => {
    expect(result.jobs[1]).toMatchObject({
      location: "San Francisco",
      postedAt: null,
      description: "- Evaluate LLM outputs\n- Ship RAG features",
      sourceFields: { "Workplace type": "OnSite", Remote: "no", "Employment type": "Contract", Department: "Research" },
    });
  });

  it("asks for compensation in the board URL", () => {
    expect(ashbyUrl("railway")).toBe("https://api.ashbyhq.com/posting-api/job-board/railway?includeCompensation=true");
  });
});
