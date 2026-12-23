import { z } from "zod";
import { MAX_POSTING_AGE_DAYS } from "@config/filters";
import { HIMALAYAS_SEARCH } from "@config/sources";
import { requestOptions, runTargets } from "./board";
import { htmlToText } from "./html";
import type { HttpClient } from "./http";
import {
  fields,
  formatSalaryRange,
  formatUtcOffsets,
  joinNonEmpty,
  parseEnvelope,
  parseEpochSeconds,
  parseItems,
  summarizeCountries,
} from "./parse";
import type { ParseResult, SourceAdapter } from "./types";

/*
 * Himalayas public API (https://himalayas.app/api). Its search can be limited to jobs open
 * to applicants in one country, worldwide roles included, so every result is already open
 * to Azerbaijan. Terms: use applicationLink unchanged for Apply, show Himalayas as the
 * source, and do not pass the jobs on to other job boards.
 */
export const himalayasSearchUrl = (query: string, page: number) =>
  `https://himalayas.app/jobs/api/search?q=${encodeURIComponent(query)}&country=${HIMALAYAS_SEARCH.country}&sort=recent&page=${page}`;

const HimalayasJob = z.object({
  guid: z.string().min(1),
  title: z.string().min(1),
  companyName: z.string().nullish(),
  employmentType: z.string().nullish(),
  seniority: z.array(z.string()).nullish(),
  /** Countries where candidates must be located; empty means anywhere. */
  locationRestrictions: z.array(z.string()).nullish(),
  /** UTC offsets where candidates must be located. */
  timezoneRestrictions: z.array(z.number()).nullish(),
  minSalary: z.number().nullish(),
  maxSalary: z.number().nullish(),
  currency: z.string().nullish(),
  salaryPeriod: z.string().nullish(),
  description: z.string().nullish(),
  pubDate: z.number().nullish(),
  applicationLink: z.string().min(1),
});

const HimalayasPage = z.object({ jobs: z.array(z.unknown()) });

export function parseHimalayasPage(body: unknown): ParseResult {
  const page = parseEnvelope(HimalayasPage, body, "Himalayas search");
  return parseItems(page.jobs, HimalayasJob, (job, raw) => ({
    source: "himalayas",
    externalId: job.guid,
    url: job.applicationLink,
    title: job.title.trim(),
    company: job.companyName?.trim() || null,
    location: summarizeCountries(job.locationRestrictions ?? [], "Azerbaijan"),
    postedAt: parseEpochSeconds(job.pubDate),
    description: htmlToText(job.description ?? ""),
    sourceFields: fields({
      "Employment type": job.employmentType,
      Seniority: joinNonEmpty(job.seniority ?? [], ", "),
      "Candidate time zones": formatUtcOffsets(job.timezoneRestrictions ?? []),
      Salary: formatSalaryRange(job.minSalary, job.maxSalary, job.currency, job.salaryPeriod),
    }),
    payload: raw,
  }));
}

const ageLimitMs = MAX_POSTING_AGE_DAYS * 24 * 60 * 60 * 1000;

export function createHimalayasSource(options: { apiKey?: string; now?: () => number } = {}): SourceAdapter {
  const headers = options.apiKey ? { Authorization: `Bearer ${options.apiKey}` } : undefined;
  const now = options.now ?? Date.now;
  return {
    source: "himalayas",
    fetchJobs: (http: HttpClient) =>
      runTargets("himalayas", HIMALAYAS_SEARCH.queries, (query) => query, async (query) => {
        const result = { jobs: [] as ParseResult["jobs"], invalid: 0, fromCache: true };
        for (let page = 1; page <= HIMALAYAS_SEARCH.maxPagesPerQuery; page += 1) {
          const cacheKey = `himalayas/${query.replace(/\W+/g, "-")}-p${page}`;
          const response = await http.getJson(himalayasSearchUrl(query, page), requestOptions("himalayas", cacheKey, headers));
          const parsed = parseHimalayasPage(response.body);
          result.jobs.push(...parsed.jobs);
          result.invalid += parsed.invalid.length;
          result.fromCache &&= response.fromCache;
          // Results are newest first: once a page reaches past the age limit, older pages are useless.
          const oldest = Math.min(...parsed.jobs.map((job) => job.postedAt?.getTime() ?? Infinity));
          if (parsed.jobs.length === 0 || now() - oldest > ageLimitMs) break;
        }
        return result;
      }),
  };
}
