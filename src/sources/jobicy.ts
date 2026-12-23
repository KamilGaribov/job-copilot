import { z } from "zod";
import { MAX_POSTING_AGE_DAYS } from "@config/filters";
import { JOBICY_SEARCH } from "@config/sources";
import { requestOptions, runTargets } from "./board";
import { htmlToText } from "./html";
import type { HttpClient } from "./http";
import { fields, formatSalaryRange, joinNonEmpty, parseDate, parseEnvelope, parseItems, SourceId } from "./parse";
import type { ParseResult, SourceAdapter } from "./types";

/*
 * Jobicy public Jobs API (https://jobi.cy/apidocs), software engineering category, with
 * cursor pages. Its notice: credit Jobicy with a direct link and send Apply buttons to the
 * job URL from the feed. Its docs ask for at most one automated pass per hour.
 */
export const jobicyUrl = (cursor?: string) =>
  `https://jobicy.com/api/jobs?count=${JOBICY_SEARCH.perPage}&industry=${JOBICY_SEARCH.industry}` +
  (cursor ? `&cursor=${encodeURIComponent(cursor)}` : "");

const StringList = z.union([z.array(z.string()), z.string()]).nullish();
const Amount = z.union([z.number(), z.string()]).nullish();

const JobicyJob = z.object({
  id: SourceId,
  url: z.string().min(1),
  jobTitle: z.string().min(1),
  companyName: z.string().nullish(),
  jobGeo: z.string().nullish(),
  jobLevel: z.string().nullish(),
  jobType: StringList,
  pubDate: z.string().nullish(),
  salaryMin: Amount,
  salaryMax: Amount,
  salaryCurrency: z.string().nullish(),
  salaryPeriod: z.string().nullish(),
  jobDescription: z.string().nullish(),
});

const JobicyPage = z.object({
  jobs: z.array(z.unknown()),
  hasMore: z.boolean().nullish(),
  nextCursor: z.string().nullish(),
});

const asList = (value: string[] | string | null | undefined) => (Array.isArray(value) ? value : value ? [value] : []);

export function parseJobicyPage(body: unknown): ParseResult & { nextCursor: string | null } {
  const page = parseEnvelope(JobicyPage, body, "Jobicy");
  const result = parseItems(page.jobs, JobicyJob, (job, raw) => ({
    source: "jobicy",
    externalId: job.id,
    url: job.url,
    title: job.jobTitle.trim(),
    company: job.companyName?.trim() || null,
    location: job.jobGeo?.replace(/\s*,\s*/g, ", ").trim() || null,
    postedAt: parseDate(job.pubDate),
    description: htmlToText(job.jobDescription ?? ""),
    sourceFields: fields({
      "Job type": joinNonEmpty(asList(job.jobType), ", "),
      Level: job.jobLevel,
      Salary: formatSalaryRange(job.salaryMin, job.salaryMax, job.salaryCurrency, job.salaryPeriod),
    }),
    payload: raw,
  }));
  return { ...result, nextCursor: page.hasMore === false ? null : (page.nextCursor ?? null) };
}

const ageLimitMs = MAX_POSTING_AGE_DAYS * 24 * 60 * 60 * 1000;

export function createJobicySource(options: { now?: () => number } = {}): SourceAdapter {
  const now = options.now ?? Date.now;
  return {
    source: "jobicy",
    fetchJobs: (http: HttpClient) =>
      runTargets("jobicy", [JOBICY_SEARCH.industry], (industry) => industry, async () => {
        const result = { jobs: [] as ParseResult["jobs"], invalid: 0, fromCache: true };
        let cursor: string | undefined;
        for (let page = 1; page <= JOBICY_SEARCH.maxPages; page += 1) {
          const response = await http.getJson(jobicyUrl(cursor), requestOptions("jobicy", `jobicy/${JOBICY_SEARCH.industry}-p${page}`));
          const parsed = parseJobicyPage(response.body);
          result.jobs.push(...parsed.jobs);
          result.invalid += parsed.invalid.length;
          result.fromCache &&= response.fromCache;
          const oldest = Math.min(...parsed.jobs.map((job) => job.postedAt?.getTime() ?? Infinity));
          if (!parsed.nextCursor || parsed.jobs.length === 0 || now() - oldest > ageLimitMs) break;
          cursor = parsed.nextCursor;
        }
        return result;
      }),
  };
}
