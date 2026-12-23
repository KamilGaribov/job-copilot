import { describe, expect, it } from "vitest";
import { loadSourceFixture, unexpectedText } from "../../tests/fixtures/sources/load";
import { createHnSource, findHiringThread, hnItemUrl, hnSearchUrl, parseHiringThread } from "./hn";
import type { HttpClient } from "./http";

describe("findHiringThread", () => {
  it("picks the newest 'Who is hiring?' thread, not 'Who wants to be hired?'", () => {
    expect(findHiringThread(loadSourceFixture("hn-search"))).toEqual({
      id: "90000001",
      title: "Ask HN: Who is hiring? (December 2026)",
    });
  });

  it("returns null when there is no hiring thread", () => {
    expect(findHiringThread({ hits: [] })).toBeNull();
  });
});

describe("parseHiringThread", () => {
  const result = parseHiringThread(loadSourceFixture("hn-thread"));

  it("turns each top-level comment into a job and ignores replies, deleted and junk comments", () => {
    expect(result.jobs.map((job) => job.externalId)).toEqual(["90000011", "90000013", "90000014"]);
    expect(result.invalid).toEqual([]);
  });

  it("reads company and title from the 'Company | Role | ...' first line and keeps full links", () => {
    expect(result.jobs[0]).toMatchObject({
      source: "hn",
      url: "https://news.ycombinator.com/item?id=90000011",
      company: "Fictional Robotics",
      title: "Fictional Robotics | Senior Full-Stack Engineer | REMOTE (UTC-2 to UTC+5) | $70/h",
      location: null,
      postedAt: new Date("2026-12-01T16:02:00.000Z"),
      description: [
        "Fictional Robotics | Senior Full-Stack Engineer | REMOTE (UTC-2 to UTC+5) | $70/h",
        "",
        'We build "AI copilots" for warehouses. Stack: TypeScript, Next.js & Postgres.',
        "",
        // HN shortens long URLs in the visible text; the href has the full one.
        "Apply: https://example.com/careers/senior-full-stack-engineer-remote or email jobs@example.com",
      ].join("\n"),
      sourceFields: { Thread: "Ask HN: Who is hiring? (December 2026)" },
    });
  });

  it("leaves the company empty when the post does not follow the convention", () => {
    expect(result.jobs[1]).toMatchObject({
      company: null,
      title: "We are a small studio in Lisbon hiring a backend developer, onsite only.",
      description:
        "We are a small studio in Lisbon hiring a backend developer, onsite only.\n\nDetails: our jobs page (https://example.org/jobs)",
    });
    expect(result.jobs[2]).toMatchObject({ company: "Example Data Co.", postedAt: null });
  });

  it("stores the post without its replies", () => {
    expect(result.jobs[0]?.payload).not.toHaveProperty("children");
    expect(result.jobs[0]?.payload).toMatchObject({ id: 90000011, author: "example_founder", points: null });
  });
});

describe("createHnSource", () => {
  it("finds the thread, then fetches its comment tree in one request", async () => {
    const urls: string[] = [];
    const http: HttpClient = {
      getText: unexpectedText,
      async getJson(url) {
        urls.push(url);
        return { body: loadSourceFixture(url === hnSearchUrl() ? "hn-search" : "hn-thread"), fromCache: false };
      },
    };
    const run = await createHnSource().fetchJobs(http);
    expect(urls).toEqual([hnSearchUrl(), hnItemUrl("90000001")]);
    expect(run.jobs).toHaveLength(3);
    expect(run.targets).toEqual([
      { target: "Ask HN: Who is hiring? (December 2026)", jobs: 3, invalid: 0, fromCache: false, error: null },
    ]);
  });
});
