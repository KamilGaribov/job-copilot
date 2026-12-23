import { z } from "zod";
import { REMOTIVE_CATEGORY, SOURCE_SETTINGS } from "@config/sources";
import { htmlToText } from "./html";
import type { HttpClient } from "./http";
import { fields, joinNonEmpty, parseDate, parseEnvelope, parseItems, SourceId } from "./parse";
import type { ParseResult, SourceAdapter, SourceRun } from "./types";

/*
 * Remotive's API terms (the "0-legal-notice" field of every response):
 * - link back to the job's Remotive URL and name Remotive as the source;
 * - do not request more than about 4 times a day (enforced by minRefetchMs in config/sources.ts);
 * - jobs are delayed by 24 hours compared with the website.
 * We keep the Remotive URL as the job URL, so every place that links a job credits Remotive.
 */
export const remotiveUrl = (category = REMOTIVE_CATEGORY) =>
  `https://remotive.com/api/remote-jobs?category=${encodeURIComponent(category)}`;

const nullableText = z.string().nullish();

const RemotiveJob = z.object({
  id: SourceId,
  url: z.string().min(1),
  title: z.string().min(1),
  company_name: nullableText,
  category: nullableText,
  tags: z.array(z.string()).nullish(),
  job_type: nullableText,
  publication_date: nullableText,
  candidate_required_location: nullableText,
  salary: nullableText,
  description: nullableText,
});

const RemotiveFeed = z.object({ jobs: z.array(z.unknown()) });

export function parseRemotiveFeed(body: unknown): ParseResult {
  const feed = parseEnvelope(RemotiveFeed, body, "Remotive");
  return parseItems(feed.jobs, RemotiveJob, (job, raw) => ({
    source: "remotive",
    externalId: job.id,
    url: job.url,
    title: job.title.trim(),
    company: job.company_name?.trim() || null,
    location: job.candidate_required_location?.trim() || null,
    postedAt: parseDate(job.publication_date),
    description: htmlToText(job.description ?? ""),
    sourceFields: fields({
      "Job type": job.job_type,
      Salary: job.salary,
      Category: job.category,
      Tags: joinNonEmpty(job.tags ?? [], ", "),
    }),
    payload: raw,
  }));
}

export function createRemotiveSource(): SourceAdapter {
  const settings = SOURCE_SETTINGS.remotive;
  return {
    source: "remotive",
    async fetchJobs(http: HttpClient): Promise<SourceRun> {
      const target = REMOTIVE_CATEGORY;
      try {
        const { body, fromCache } = await http.getJson(remotiveUrl(), {
          cacheKey: `remotive/${target}`,
          ttlMs: settings.cacheTtlMs,
          minRefetchMs: settings.minRefetchMs,
        });
        const result = parseRemotiveFeed(body);
        return {
          source: "remotive",
          jobs: result.jobs,
          targets: [{ target, jobs: result.jobs.length, invalid: result.invalid.length, fromCache, error: null }],
        };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return {
          source: "remotive",
          jobs: [],
          targets: [{ target, jobs: 0, invalid: 0, fromCache: false, error: message }],
        };
      }
    },
  };
}
