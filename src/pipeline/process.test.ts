import { describe, expect, it } from "vitest";
import type { ProcessCandidate } from "@/db/queries/jobs";
import { planProcess } from "./process";

const NOW = new Date("2026-12-23T12:00:00Z");
const EARLIER = new Date("2026-12-21T00:00:00Z");
const LATER = new Date("2026-12-22T00:00:00Z");

const candidate = (rawId: number, overrides: Partial<ProcessCandidate> = {}): ProcessCandidate => ({
  rawId,
  source: "himalayas",
  title: "Senior Full-Stack Engineer",
  company: `Company ${rawId}`,
  location: "Worldwide",
  sourceFields: {},
  postedAt: new Date("2026-12-20T00:00:00Z"),
  contentUpdatedAt: EARLIER,
  jobId: null,
  normalizedAt: null,
  normalizePromptVersion: null,
  postingChars: 3_000,
  ...overrides,
});

describe("planProcess", () => {
  it("normalizes only new or changed postings that pass the pre-screen", () => {
    const plan = planProcess(
      [
        candidate(1),
        candidate(2, { title: "Account Executive" }),
        candidate(3, { location: "USA Only" }),
        candidate(4, { jobId: 40, normalizedAt: LATER, normalizePromptVersion: "job-normalize.v1" }),
        candidate(5, { jobId: 50, normalizedAt: EARLIER, contentUpdatedAt: LATER }),
        candidate(6, { source: "manual", title: null, company: null }),
      ],
      NOW,
    );
    expect(plan.toNormalize.map((c) => c.rawId)).toEqual([1, 5, 6]);
    expect(plan).toMatchObject({
      considered: 6,
      upToDate: 1,
      crossBoard: 0,
      screenedOut: { stale: 0, title: 1, not_remote: 0, location: 1 },
    });
  });

  it("redoes jobs from an older prompt version only when asked", () => {
    const old = candidate(7, { jobId: 70, normalizedAt: LATER, normalizePromptVersion: "job-normalize.v0" });
    expect(planProcess([old], NOW).toNormalize).toHaveLength(0);
    expect(planProcess([old], NOW, { renormalize: true }).toNormalize).toHaveLength(1);
  });

  it("skips a copy of a job another board already lists", () => {
    const plan = planProcess(
      [candidate(8, { source: "weworkremotely", company: "Acme" }), candidate(9, { source: "greenhouse", company: "Acme" })],
      NOW,
    );
    expect(plan.toNormalize.map((c) => c.rawId)).toEqual([9]);
    expect(plan.crossBoard).toBe(1);
  });
});
