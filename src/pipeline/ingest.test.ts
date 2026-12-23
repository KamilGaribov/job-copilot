import { describe, expect, it } from "vitest";
import type { KnownPosting } from "@/db/queries/jobs-raw";
import type { RawJob } from "@/sources/types";
import { buildIngestIndex, countPlan, planIngest, prepareJob } from "./ingest";

function rawJob(overrides: Partial<RawJob> = {}): RawJob {
  return {
    source: "greenhouse",
    externalId: "1",
    url: "https://boards.greenhouse.io/acme/jobs/1",
    title: "Senior Engineer",
    company: "Acme",
    location: "Remote",
    postedAt: null,
    description: "Build things with TypeScript.",
    sourceFields: {},
    payload: { id: 1 },
    ...overrides,
  };
}

function known(job: RawJob, id: number, extra: Partial<KnownPosting> = {}): KnownPosting {
  const prepared = prepareJob(job);
  return {
    id,
    source: prepared.source,
    externalId: prepared.externalId,
    canonicalUrl: prepared.canonicalUrl,
    contentHash: prepared.contentHash,
    duplicateOfId: null,
    ...extra,
  };
}

describe("prepareJob", () => {
  it("adds the dedupe keys and strips NUL characters Postgres would reject", () => {
    const job = prepareJob(rawJob({ description: "Bad\u0000byte", url: "https://boards.greenhouse.io/acme/jobs/1?gh_src=x", payload: { t: "a\u0000b" } }));
    expect(job.description).toBe("Badbyte");
    expect(job.payload).toEqual({ t: "ab" });
    expect(job.canonicalUrl).toBe("https://boards.greenhouse.io/acme/jobs/1");
    expect(job.contentHash).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("planIngest", () => {
  it("inserts new postings as originals", () => {
    const plan = planIngest(
      [prepareJob(rawJob()), prepareJob(rawJob({ externalId: "2", url: null, title: "Designer" }))],
      buildIngestIndex([]),
    );
    expect(plan.actions.map((a) => [a.kind, a.kind === "insert" ? a.duplicateOf : null])).toEqual([
      ["insert", null],
      ["insert", null],
    ]);
  });

  it("touches a known posting that did not change and updates one that did", () => {
    const same = rawJob();
    const edited = rawJob({ externalId: "2", url: null, title: "Staff Engineer" });
    const index = buildIngestIndex([known(same, 10), known({ ...edited, title: "Old title" }, 11)]);
    const plan = planIngest([prepareJob(same), prepareJob(edited)], index);
    expect(plan.actions).toEqual([
      { kind: "touch", id: 10 },
      { kind: "update", id: 11, job: expect.objectContaining({ title: "Staff Engineer" }) },
    ]);
  });

  it("counts a source id seen twice in one run once", () => {
    const plan = planIngest([prepareJob(rawJob()), prepareJob(rawJob())], buildIngestIndex([]));
    expect(plan.actions).toHaveLength(1);
    expect(plan.repeated).toBe(1);
  });

  it("marks a reposted text under a new id as a duplicate of the original row", () => {
    // Row 6 is itself a duplicate of row 5: the new copy must point at 5, not at 6.
    const original = rawJob({ externalId: "old", url: null });
    const index = buildIngestIndex([known(original, 6, { duplicateOfId: 5 })]);
    const plan = planIngest([prepareJob(rawJob({ externalId: "new", url: null }))], index);
    expect(plan.actions).toEqual([{ kind: "insert", job: expect.anything(), duplicateOf: { kind: "existing", id: 5 } }]);
  });

  it("matches a different source by canonical URL, e.g. a pasted link with tracking params", () => {
    const index = buildIngestIndex([known(rawJob(), 7)]);
    const pasted = rawJob({
      source: "manual",
      externalId: "paste-1",
      url: "https://job-boards.greenhouse.io/acme/jobs/1?utm_source=linkedin",
      description: "Text copied from the web page, formatted differently.",
    });
    const plan = planIngest([prepareJob(pasted)], index);
    expect(plan.actions[0]).toMatchObject({ kind: "insert", duplicateOf: { kind: "existing", id: 7 } });
  });

  it("links duplicates inside one run to the first copy", () => {
    const jobs = [
      prepareJob(rawJob({ externalId: "a", url: null })),
      prepareJob(rawJob({ externalId: "b", url: null, location: "Remote, EMEA" })),
      prepareJob(rawJob({ externalId: "c", url: null })),
    ];
    const plan = planIngest(jobs, buildIngestIndex([]));
    expect(plan.actions.map((a) => (a.kind === "insert" ? a.duplicateOf : "other"))).toEqual([
      null,
      // Same text, different region: a separate job.
      null,
      { kind: "planned", action: 0 },
    ]);
    expect(countPlan(plan, 3)).toEqual({ received: 3, inserted: 2, duplicates: 1, updated: 0, unchanged: 0, repeated: 0 });
  });
});
