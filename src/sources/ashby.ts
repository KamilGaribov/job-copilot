import { z } from "zod";
import { companiesFor, type Company } from "@config/companies";
import { createBoardSource } from "./board";
import { htmlToText, tidyText } from "./html";
import { fields, joinNonEmpty, parseDate, parseEnvelope, parseItems } from "./parse";
import type { ParseResult, SourceAdapter } from "./types";

// Docs: https://developers.ashbyhq.com/docs/public-job-posting-api (public, no key).
export const ashbyUrl = (token: string) =>
  `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(token)}?includeCompensation=true`;

const nullableText = z.string().nullish();

const AshbyJob = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  jobUrl: nullableText,
  location: nullableText,
  secondaryLocations: z.array(z.object({ location: nullableText })).nullish(),
  isListed: z.boolean().nullish(),
  isRemote: z.boolean().nullish(),
  workplaceType: nullableText,
  employmentType: nullableText,
  department: nullableText,
  team: nullableText,
  publishedAt: nullableText,
  descriptionPlain: nullableText,
  descriptionHtml: nullableText,
  compensation: z
    .object({
      compensationTierSummary: nullableText,
      scrapeableCompensationSalarySummary: nullableText,
    })
    .nullish(),
});

const AshbyBoard = z.object({ jobs: z.array(z.unknown()) });

export function parseAshbyBoard(body: unknown, company: Company): ParseResult {
  const board = parseEnvelope(AshbyBoard, body, "Ashby job board");
  return parseItems(board.jobs, AshbyJob, (job, raw) => {
    // Unlisted postings are reachable only by direct link: the company does not advertise them.
    if (job.isListed === false) return null;
    const secondary = (job.secondaryLocations ?? []).map((entry) => entry.location);
    return {
      source: "ashby",
      externalId: job.id,
      url: job.jobUrl ?? null,
      title: job.title.trim(),
      company: company.name,
      location: joinNonEmpty([job.location, ...secondary], "; "),
      postedAt: parseDate(job.publishedAt),
      description: tidyText(job.descriptionPlain ?? htmlToText(job.descriptionHtml ?? "")),
      sourceFields: fields({
        "Workplace type": job.workplaceType,
        Remote: job.isRemote,
        "Employment type": job.employmentType,
        Department: joinNonEmpty([job.department, job.team], " / "),
        Compensation:
          job.compensation?.compensationTierSummary ?? job.compensation?.scrapeableCompensationSalarySummary,
      }),
      payload: raw,
    };
  });
}

export function createAshbySource(companies = companiesFor("ashby")): SourceAdapter {
  return createBoardSource({ source: "ashby", companies, url: ashbyUrl, parse: parseAshbyBoard });
}
