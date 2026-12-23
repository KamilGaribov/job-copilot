import { describe, expect, it } from "vitest";
import { HIMALAYAS_SEARCH } from "@config/sources";
import { fakeHttp, loadSourceFixture } from "../../tests/fixtures/sources/load";
import { createHimalayasSource, himalayasSearchUrl, parseHimalayasPage } from "./himalayas";

describe("parseHimalayasPage", () => {
  const result = parseHimalayasPage(loadSourceFixture("himalayas-search"));

  it("maps a worldwide job with its time zones and salary", () => {
    expect(result.jobs[0]).toMatchObject({
      source: "himalayas",
      externalId: "https://himalayas.app/companies/orbit-example/jobs/senior-full-stack-engineer",
      // Terms: the Apply link must be applicationLink, unchanged.
      url: "https://himalayas.app/companies/orbit-example/jobs/senior-full-stack-engineer",
      title: "Senior Full-Stack Engineer",
      company: "Orbit Example",
      location: "Worldwide",
      postedAt: new Date(1798010571 * 1000),
      description: "Own product features end to end.\n\n- TypeScript\n- Next.js",
      sourceFields: {
        "Employment type": "Full Time",
        Seniority: "Senior",
        "Candidate time zones": "UTC−11 to UTC+14",
        Salary: "90,000–120,000 USD (annual)",
      },
    });
  });

  it("summarizes a long country list and keeps hourly pay", () => {
    expect(result.jobs[1]).toMatchObject({
      location: "12 countries, including Azerbaijan",
      description: "Build LLM features with RAG & evals.",
      sourceFields: {
        "Employment type": "Contractor",
        Seniority: "Mid-level, Senior",
        "Candidate time zones": "UTC+0 to UTC+4",
        Salary: "45–60 EUR (hourly)",
      },
    });
  });

  it("reports a job without an apply link", () => {
    expect(result.invalid).toEqual([
      { externalId: null, message: expect.stringContaining("applicationLink") },
    ]);
  });
});

describe("createHimalayasSource", () => {
  const fixture = loadSourceFixture("himalayas-search");

  it("searches jobs open to Azerbaijan per keyword, pages until empty and drops repeats", async () => {
    const http = fakeHttp((url) => (url.endsWith("page=1") ? fixture : { jobs: [] }));
    const run = await createHimalayasSource({ apiKey: "free-key", now: () => 1798031099 * 1000 }).fetchJobs(http);

    expect(http.calls[0]?.url).toBe(himalayasSearchUrl("full stack", 1));
    expect(http.calls[0]?.url).toContain("country=AZ");
    expect(http.calls[0]?.options.headers).toEqual({ Authorization: "Bearer free-key" });
    expect(http.calls).toHaveLength(HIMALAYAS_SEARCH.queries.length * 2);
    expect(run.jobs).toHaveLength(2);
    expect(run.targets[0]).toEqual({ target: "full stack", jobs: 2, invalid: 1, fromCache: false, error: null });
    expect(run.targets[1]?.jobs).toBe(0);
  });

  it("stops paging once results are older than the age limit", async () => {
    const http = fakeHttp(() => fixture);
    const fortyDaysLater = (1798010571 + 40 * 86_400) * 1000;
    await createHimalayasSource({ now: () => fortyDaysLater }).fetchJobs(http);
    expect(http.calls).toHaveLength(HIMALAYAS_SEARCH.queries.length);
    expect(http.calls[0]?.options.headers).toBeUndefined();
  });
});
