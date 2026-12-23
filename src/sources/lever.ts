import { z } from "zod";
import { companiesFor, type Company } from "@config/companies";
import { createBoardSource } from "./board";
import { htmlToText, tidyText } from "./html";
import { fields, joinNonEmpty, parseDate, parseEnvelope, parseItems } from "./parse";
import type { ParseResult, SourceAdapter } from "./types";

// Docs: https://github.com/lever/postings-api (public postings, no key).
export const leverUrl = (token: string) => `https://api.lever.co/v0/postings/${encodeURIComponent(token)}?mode=json`;

const nullableText = z.string().nullish();

const LeverPosting = z.object({
  id: z.string().min(1),
  text: z.string().min(1),
  hostedUrl: nullableText,
  createdAt: z.number().nullish(),
  workplaceType: nullableText,
  country: nullableText,
  categories: z
    .object({
      commitment: nullableText,
      department: nullableText,
      location: nullableText,
      team: nullableText,
      allLocations: z.array(z.string()).nullish(),
    })
    .nullish(),
  /** Opening plus body, already plain text. */
  descriptionPlain: nullableText,
  description: nullableText,
  /** Sections such as "Requirements", each an HTML list. */
  lists: z.array(z.object({ text: z.string(), content: z.string() })).nullish(),
  additionalPlain: nullableText,
  salaryRange: z
    .object({
      min: z.number().nullish(),
      max: z.number().nullish(),
      currency: nullableText,
      interval: nullableText,
    })
    .nullish(),
  salaryDescriptionPlain: nullableText,
});

const LeverPostings = z.array(z.unknown());

export function parseLeverPostings(body: unknown, company: Company): ParseResult {
  const postings = parseEnvelope(LeverPostings, body, "Lever postings");
  return parseItems(postings, LeverPosting, (posting, raw) => {
    const intro = posting.descriptionPlain ?? htmlToText(posting.description ?? "");
    const sections = (posting.lists ?? []).map((list) => `${list.text.trim()}\n${htmlToText(list.content)}`);
    const description = [intro, ...sections, posting.additionalPlain ?? ""]
      .map((part) => tidyText(part))
      .filter(Boolean)
      .join("\n\n");
    const locations = posting.categories?.allLocations ?? [];

    return {
      source: "lever",
      externalId: posting.id,
      url: posting.hostedUrl ?? null,
      title: posting.text.trim(),
      company: company.name,
      location: posting.categories?.location?.trim() || joinNonEmpty(locations, "; "),
      postedAt: parseDate(posting.createdAt),
      description,
      sourceFields: fields({
        "Workplace type": posting.workplaceType,
        Commitment: posting.categories?.commitment,
        Department: joinNonEmpty([posting.categories?.department, posting.categories?.team], " / "),
        Country: posting.country,
        "All locations": locations.length > 1 ? joinNonEmpty(locations, "; ") : null,
        Salary: formatSalary(posting.salaryRange) ?? posting.salaryDescriptionPlain,
      }),
      payload: raw,
    };
  });
}

type SalaryRange = z.infer<typeof LeverPosting>["salaryRange"];

function formatSalary(range: SalaryRange): string | null {
  if (!range || (range.min == null && range.max == null)) return null;
  const amount = [range.min, range.max]
    .filter((value): value is number => value != null)
    .map((value) => value.toLocaleString("en-US"))
    .join("–");
  return [amount, range.currency, range.interval ? `(${range.interval})` : null].filter(Boolean).join(" ");
}

export function createLeverSource(companies = companiesFor("lever")): SourceAdapter {
  return createBoardSource({ source: "lever", companies, url: leverUrl, parse: parseLeverPostings });
}
