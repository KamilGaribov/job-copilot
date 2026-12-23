import { describe, expect, it } from "vitest";
import { loadSourceFixture, unexpectedText } from "../../tests/fixtures/sources/load";
import { createBoardSource, runTargets } from "./board";
import { greenhouseUrl, parseGreenhouseBoard } from "./greenhouse";
import { SourceHttpError, type HttpClient } from "./http";

describe("createBoardSource", () => {
  it("keeps going when one company board fails, and reports each board", async () => {
    const requested: { url: string; cacheKey: string }[] = [];
    const http: HttpClient = {
      getText: unexpectedText,
      async getJson(url, { cacheKey }) {
        requested.push({ url, cacheKey });
        if (url.includes("/gone/")) throw new SourceHttpError("HTTP 404", url, 404);
        return { body: loadSourceFixture("greenhouse-board"), fromCache: true };
      },
    };
    const source = createBoardSource({
      source: "greenhouse",
      companies: [
        { name: "Gone", ats: "greenhouse", token: "gone" },
        { name: "Example", ats: "greenhouse", token: "examplecorp" },
      ],
      url: greenhouseUrl,
      parse: parseGreenhouseBoard,
    });

    const run = await source.fetchJobs(http);

    expect(requested).toEqual([
      { url: greenhouseUrl("gone"), cacheKey: "greenhouse/gone" },
      { url: greenhouseUrl("examplecorp"), cacheKey: "greenhouse/examplecorp" },
    ]);
    expect(run.jobs).toHaveLength(2);
    expect(run.targets).toEqual([
      { target: "gone", jobs: 0, invalid: 0, fromCache: false, error: "HTTP 404" },
      { target: "examplecorp", jobs: 2, invalid: 1, fromCache: true, error: null },
    ]);
  });
});

describe("runTargets", () => {
  it("drops a job repeated within one target and across targets", async () => {
    const company = { name: "GitLab", ats: "greenhouse", token: "gitlab" } as const;
    const sample = parseGreenhouseBoard(loadSourceFixture("greenhouse-board"), company).jobs[0]!;
    const job = (externalId: string) => ({ ...sample, externalId });
    const results = { a: [job("1"), job("2"), job("1")], b: [job("2"), job("3")] };
    const run = await runTargets("greenhouse", ["a", "b"] as const, (target) => target, async (target) => ({
      jobs: results[target],
      invalid: 0,
      fromCache: false,
    }));
    expect(run.jobs.map((j) => j.externalId)).toEqual(["1", "2", "3"]);
    expect(run.targets.map((t) => t.jobs)).toEqual([2, 1]);
  });
});
