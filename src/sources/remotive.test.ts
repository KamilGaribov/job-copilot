import { describe, expect, it } from "vitest";
import { SOURCE_SETTINGS } from "@config/sources";
import { loadSourceFixture, unexpectedText } from "../../tests/fixtures/sources/load";
import type { HttpClient } from "./http";
import { createRemotiveSource, parseRemotiveFeed, remotiveUrl } from "./remotive";

describe("parseRemotiveFeed", () => {
  const result = parseRemotiveFeed(loadSourceFixture("remotive-feed"));

  it("maps a job and keeps the Remotive URL for attribution", () => {
    expect(result.jobs[0]).toMatchObject({
      source: "remotive",
      externalId: "2000001",
      url: "https://remotive.com/remote-jobs/software-development/senior-node-engineer-2000001",
      title: "Senior Node.js Engineer",
      company: "Fictional Apps",
      location: "Europe, Western Asia (Middle East)",
      // Remotive dates carry no offset: read as UTC.
      postedAt: new Date("2026-12-18T17:17:18.000Z"),
      description: 'Who we are\n\nFictional Apps builds "boring" software.\n\n- Node.js\n- AWS Lambda',
      sourceFields: {
        "Job type": "contract",
        Salary: "$45 - $60 /hour",
        Category: "Software Development",
        Tags: "node.js, typescript, aws",
      },
    });
  });

  it("accepts numeric ids and drops empty fields", () => {
    expect(result.jobs[1]).toMatchObject({
      externalId: "2000002",
      location: "Worldwide",
      sourceFields: { "Job type": "full_time", Category: "Software Development" },
    });
  });

  it("reports a job without a URL", () => {
    expect(result.jobs).toHaveLength(2);
    expect(result.invalid).toEqual([{ externalId: "2000003", message: expect.stringContaining("url") }]);
  });
});

describe("createRemotiveSource", () => {
  it("requests the software category under Remotive's refetch floor", async () => {
    const calls: { url: string; options: unknown }[] = [];
    const http: HttpClient = {
      getText: unexpectedText,
      async getJson(url, options) {
        calls.push({ url, options });
        return { body: loadSourceFixture("remotive-feed"), fromCache: false };
      },
    };
    const run = await createRemotiveSource().fetchJobs(http);
    expect(calls).toEqual([
      {
        url: remotiveUrl(),
        options: expect.objectContaining({ cacheKey: "remotive/software-dev", minRefetchMs: SOURCE_SETTINGS.remotive.minRefetchMs }),
      },
    ]);
    expect(remotiveUrl()).toBe("https://remotive.com/api/remote-jobs?category=software-dev");
    expect(run.targets).toEqual([{ target: "software-dev", jobs: 2, invalid: 1, fromCache: false, error: null }]);
  });

  it("reports a failed request instead of throwing", async () => {
    const http: HttpClient = {
      getText: unexpectedText,
      async getJson() {
        throw new Error("HTTP 503");
      },
    };
    const run = await createRemotiveSource().fetchJobs(http);
    expect(run.jobs).toEqual([]);
    expect(run.targets[0]?.error).toBe("HTTP 503");
  });
});
