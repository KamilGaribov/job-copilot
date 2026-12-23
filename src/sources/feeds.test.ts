import { describe, expect, it } from "vitest";
import { DJINNI_KEYWORDS, SOURCE_SETTINGS, WWR_CATEGORIES } from "@config/sources";
import { fakeHttp, loadSourceFixture, loadXmlFixture } from "../../tests/fixtures/sources/load";
import { createDjinniSource, djinniFeedUrl, parseDjinniFeed } from "./djinni";
import { createJobicySource, jobicyUrl, parseJobicyPage } from "./jobicy";
import { createRemoteOkSource, parseRemoteOkFeed } from "./remoteok";
import { parseRssItems } from "./rss";
import { createWwrSource, parseWwrFeed, wwrFeedUrl } from "./weworkremotely";

describe("parseRemoteOkFeed", () => {
  const result = parseRemoteOkFeed(loadSourceFixture("remoteok-feed"));

  it("skips the legal notice and maps jobs with yearly USD pay", () => {
    expect(result.jobs[0]).toMatchObject({
      source: "remoteok",
      externalId: "1100001",
      url: "https://remoteOK.com/remote-jobs/remote-senior-react-engineer-example-tools-1100001",
      title: "Senior React Engineer",
      company: "Example Tools",
      location: "Worldwide",
      postedAt: new Date("2026-12-22T08:00:40Z"),
      description: "Join a remote-first team.",
      sourceFields: { Salary: "90,000–120,000 USD (per year)", Tags: "react, typescript, senior" },
    });
  });

  it("treats zero pay as not stated, falls back to the epoch date and repairs double-encoded text", () => {
    expect(result.jobs[1]).toMatchObject({
      externalId: "1100002",
      location: null,
      description: "Python and Postgres. It’s async — café hours.",
      postedAt: new Date(1797840000 * 1000),
      sourceFields: {},
    });
    expect(result.invalid).toEqual([{ externalId: "1100003", message: expect.stringContaining("position") }]);
  });

  it("fetches the feed once", async () => {
    const http = fakeHttp(() => loadSourceFixture("remoteok-feed"));
    const run = await createRemoteOkSource().fetchJobs(http);
    expect(http.calls.map((call) => call.url)).toEqual(["https://remoteok.com/api"]);
    expect(run.targets).toEqual([{ target: "latest", jobs: 2, invalid: 1, fromCache: false, error: null }]);
  });
});

describe("parseJobicyPage", () => {
  const result = parseJobicyPage(loadSourceFixture("jobicy-page"));

  it("maps jobs, accepting job types as a list or a string", () => {
    expect(result.jobs[0]).toMatchObject({
      source: "jobicy",
      externalId: "170001",
      url: "https://jobicy.com/jobs/170001-senior-node-engineer",
      title: "Senior Node.js Engineer",
      company: "Fictional Fintech",
      location: "Austria, Croatia, Europe",
      postedAt: new Date("2026-12-23T12:04:41Z"),
      description: "Build payment APIs in Node.js.",
      sourceFields: { "Job type": "Full-Time, Contract", Level: "Senior", Salary: "70,000–95,000 EUR (yearly)" },
    });
    expect(result.jobs[1]?.sourceFields).toEqual({ "Job type": "Full-Time", Level: "Any" });
  });

  it("has no next page when hasMore is false", () => {
    expect(result.nextCursor).toBeNull();
  });

  it("requests the software engineering category under Jobicy's hourly floor", async () => {
    const http = fakeHttp(() => loadSourceFixture("jobicy-page"));
    const run = await createJobicySource({ now: () => Date.parse("2026-12-23T13:00:00Z") }).fetchJobs(http);
    expect(http.calls).toHaveLength(1);
    expect(http.calls[0]?.url).toBe(jobicyUrl());
    expect(http.calls[0]?.options.minRefetchMs).toBe(SOURCE_SETTINGS.jobicy.minRefetchMs);
    expect(run.jobs).toHaveLength(2);
  });
});

describe("parseWwrFeed", () => {
  const result = parseWwrFeed(loadXmlFixture("wwr-feed"));

  it("splits 'Company: Title', strips flag emoji and decodes the escaped HTML", () => {
    expect(result.jobs[0]).toMatchObject({
      source: "weworkremotely",
      externalId: "https://weworkremotely.com/remote-jobs/northwind-example-senior-full-stack-developer",
      title: "Senior Full-Stack Developer",
      company: "Northwind Example",
      location: "Anywhere in the World",
      postedAt: new Date("2026-12-22T18:58:07Z"),
      description: 'We build "calm" software. Async team.',
      sourceFields: {
        Countries: "Azerbaijan, Germany, Poland",
        "Job type": "Contract",
        Skills: "React, Node.js, PostgreSQL",
        Expires: "Thu, 21 Jan 2027 18:58:07 +0000",
      },
    });
  });

  it("handles a title without a company and a CDATA description", () => {
    expect(result.jobs[1]).toMatchObject({
      title: "Backend Engineer without company prefix",
      company: null,
      location: "Europe Only",
      description: "Elixir & Postgres.",
    });
  });

  it("reads each configured category feed as text", async () => {
    const http = fakeHttp(() => loadXmlFixture("wwr-feed"));
    const run = await createWwrSource().fetchJobs(http);
    expect(http.calls.map((call) => call.url)).toEqual(WWR_CATEGORIES.map(wwrFeedUrl));
    // The same fixture for every category: repeats are dropped within the run.
    expect(run.jobs).toHaveLength(2);
  });
});

describe("parseDjinniFeed", () => {
  const result = parseDjinniFeed(loadXmlFixture("djinni-feed"));

  it("takes the numeric id from the link and marks the remote feed filter", () => {
    expect(result.jobs[0]).toMatchObject({
      source: "djinni",
      externalId: "900001",
      url: "https://djinni.co/jobs/900001-senior-full-stack-engineer-node-js-react/",
      title: "Senior Full-Stack Engineer (Node.js / React)",
      company: null,
      postedAt: new Date("2026-12-20T14:42:29Z"),
      description: "Fictional product company, remote.\n\nОбов'язки\n\n- писати TypeScript",
      sourceFields: { Keywords: "Fullstack", "Feed filter": "remote" },
    });
    expect(result.jobs[1]).toMatchObject({ externalId: "900002", sourceFields: { Keywords: "Python" } });
  });

  it("requests one remote feed per keyword", async () => {
    const http = fakeHttp(() => loadXmlFixture("djinni-feed"));
    await createDjinniSource().fetchJobs(http);
    expect(http.calls.map((call) => call.url)).toEqual(DJINNI_KEYWORDS.map(djinniFeedUrl));
    expect(djinniFeedUrl("Node.js")).toBe("https://djinni.co/jobs/rss/?primary_keyword=Node.js&employment=remote");
  });
});

describe("parseRssItems", () => {
  it("returns a list for one item, an empty list for none, and rejects non-RSS", () => {
    const one = '<rss version="2.0"><channel><title>t</title><item><title>Only</title></item></channel></rss>';
    expect(parseRssItems(one)).toEqual([{ title: "Only" }]);
    expect(parseRssItems('<rss version="2.0"><channel><title>t</title></channel></rss>')).toEqual([]);
    expect(() => parseRssItems("<html><body>Not a feed</body></html>")).toThrow(/not RSS/);
  });
});
