import { describe, expect, it } from "vitest";
import { getEnv } from "@/env";
import { createAshbySource } from "./ashby";
import { createDjinniSource } from "./djinni";
import { createGreenhouseSource } from "./greenhouse";
import { createHimalayasSource } from "./himalayas";
import { createHnSource } from "./hn";
import { createFileCache, createHttpClient } from "./http";
import { createJobicySource } from "./jobicy";
import { createLeverSource } from "./lever";
import { createRemoteOkSource } from "./remoteok";
import { createRemotiveSource } from "./remotive";
import { createWwrSource } from "./weworkremotely";
import type { SourceAdapter } from "./types";

/*
 * Contract check against the real APIs (no LLM, no cost). The unit tests prove the
 * parsers handle the fixtures; this proves the fixtures still look like reality.
 * When a provider renames or retypes a field, this fails first.
 * It shares the ingest cache, so it never adds to Remotive's daily request budget
 * or Jobicy's hourly one.
 */
const http = createHttpClient({ cache: createFileCache() });

const cases: [string, SourceAdapter][] = [
  ["greenhouse", createGreenhouseSource([{ name: "Wikimedia Foundation", ats: "greenhouse", token: "wikimedia" }])],
  ["lever", createLeverSource([{ name: "Metabase", ats: "lever", token: "metabase" }])],
  ["ashby", createAshbySource([{ name: "Railway", ats: "ashby", token: "railway" }])],
  ["himalayas", createHimalayasSource({ apiKey: getEnv().HIMALAYAS_API_KEY })],
  ["remotive", createRemotiveSource()],
  ["remoteok", createRemoteOkSource()],
  ["jobicy", createJobicySource()],
  ["weworkremotely", createWwrSource()],
  ["djinni", createDjinniSource()],
  ["hn", createHnSource()],
];

describe("job sources (live)", () => {
  it.each(cases)("%s returns postings that parse cleanly", async (_name, source) => {
    const run = await source.fetchJobs(http);
    for (const target of run.targets) {
      expect(target.error, `${target.target} failed`).toBeNull();
      expect(target.invalid, `${target.target} has items that no longer match the schema`).toBe(0);
    }
    expect(run.jobs.length).toBeGreaterThan(0);
    for (const job of run.jobs) {
      expect(job.externalId).not.toBe("");
      expect(job.title).toBeTruthy();
      expect(job.description.length).toBeGreaterThan(20);
      expect(job.description).not.toMatch(/<\/?(p|div|li|br)\b/i);
      expect(job.url).toMatch(/^https:\/\//);
    }
  });
});
