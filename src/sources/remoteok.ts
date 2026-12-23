import { z } from "zod";
import { requestOptions, runTargets } from "./board";
import { htmlToText } from "./html";
import type { HttpClient } from "./http";
import { fields, formatSalaryRange, joinNonEmpty, parseDate, parseEnvelope, parseEpochSeconds, parseItems, repairMojibake, SourceId } from "./parse";
import type { ParseResult, SourceAdapter } from "./types";

/*
 * Remote OK public API (https://remoteok.com/api): the latest jobs as one JSON array whose
 * first element is the legal notice. Terms: link back to the job on Remote OK (a followed
 * link) and name Remote OK as the source. We keep its URL as the job URL.
 * Its text is double-encoded UTF-8, so every string is repaired before use.
 */
export const remoteOkUrl = () => "https://remoteok.com/api";

const Amount = z.union([z.number(), z.string()]).nullish();

const RemoteOkJob = z.object({
  id: SourceId,
  position: z.string().min(1),
  company: z.string().nullish(),
  location: z.string().nullish(),
  date: z.string().nullish(),
  epoch: z.union([z.number(), z.string()]).nullish(),
  salary_min: Amount,
  salary_max: Amount,
  tags: z.array(z.string()).nullish(),
  description: z.string().nullish(),
  url: z.string().min(1),
});

const RemoteOkFeed = z.array(z.unknown());

const isLegalNotice = (item: unknown) => typeof item === "object" && item !== null && "legal" in item;

export function parseRemoteOkFeed(body: unknown): ParseResult {
  const feed = parseEnvelope(RemoteOkFeed, body, "Remote OK");
  return parseItems(feed.filter((item) => !isLegalNotice(item)), RemoteOkJob, (job, raw) => ({
    source: "remoteok",
    externalId: job.id,
    url: job.url,
    title: repairMojibake(job.position).trim(),
    company: repairMojibake(job.company ?? "").trim() || null,
    location: repairMojibake(job.location ?? "").trim() || null,
    postedAt: parseDate(job.date) ?? parseEpochSeconds(job.epoch),
    description: htmlToText(repairMojibake(job.description ?? "")),
    sourceFields: fields({
      // Remote OK states pay as yearly USD; zero means not stated.
      Salary: formatSalaryRange(job.salary_min, job.salary_max, "USD", "per year"),
      Tags: joinNonEmpty((job.tags ?? []).map(repairMojibake), ", "),
    }),
    payload: raw,
  }));
}

export function createRemoteOkSource(): SourceAdapter {
  return {
    source: "remoteok",
    fetchJobs: (http: HttpClient) =>
      runTargets("remoteok", ["latest"], (target) => target, async () => {
        const { body, fromCache } = await http.getJson(remoteOkUrl(), requestOptions("remoteok", "remoteok/latest"));
        const parsed = parseRemoteOkFeed(body);
        return { jobs: parsed.jobs, invalid: parsed.invalid.length, fromCache };
      }),
  };
}
