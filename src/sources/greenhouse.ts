import { z } from "zod";
import { companiesFor, type Company } from "@config/companies";
import { createBoardSource } from "./board";
import { encodedHtmlToText } from "./html";
import { fields, joinNonEmpty, parseDate, parseEnvelope, parseItems, SourceId } from "./parse";
import type { ParseResult, SourceAdapter } from "./types";

// Docs: https://developers.greenhouse.io/job-board.html (public, no key for GET).
export const greenhouseUrl = (token: string) =>
  `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(token)}/jobs?content=true`;

/** Companies define their own custom fields, so values are free-form (text, lists, currency ranges...). */
const MetadataValue = z.unknown();

const CurrencyRange = z.object({
  unit: z.string().nullish(),
  min_value: z.union([z.string(), z.number()]).nullish(),
  max_value: z.union([z.string(), z.number()]).nullish(),
});

/** Readable text for a custom field, or null for shapes we do not know (they stay in the payload). */
export function formatMetadataValue(value: unknown): string | null {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) return joinNonEmpty(value.filter((item) => typeof item === "string"), ", ");
  const range = CurrencyRange.safeParse(value);
  if (range.success && (range.data.min_value != null || range.data.max_value != null)) {
    const amounts = [range.data.min_value, range.data.max_value]
      .map((amount) => (amount == null ? null : Number(amount)))
      .filter((amount): amount is number => amount !== null && Number.isFinite(amount))
      .map((amount) => amount.toLocaleString("en-US"));
    return [amounts.join("–"), range.data.unit].filter(Boolean).join(" ") || null;
  }
  return null;
}

const GreenhouseJob = z.object({
  id: SourceId,
  title: z.string().min(1),
  absolute_url: z.string().nullish(),
  /** HTML, entity-encoded a second time ("&lt;p&gt;"). */
  content: z.string().nullish(),
  location: z.object({ name: z.string().nullish() }).nullish(),
  company_name: z.string().nullish(),
  first_published: z.string().nullish(),
  updated_at: z.string().nullish(),
  departments: z.array(z.object({ name: z.string() })).nullish(),
  metadata: z.array(z.object({ name: z.string(), value: MetadataValue })).nullish(),
});

const GreenhouseBoard = z.object({ jobs: z.array(z.unknown()) });

export function parseGreenhouseBoard(body: unknown, company: Company): ParseResult {
  const board = parseEnvelope(GreenhouseBoard, body, "Greenhouse board");
  return parseItems(board.jobs, GreenhouseJob, (job, raw) => {
    // Custom fields some companies add ("Remote eligible", "Salary range"...).
    const metadata = Object.fromEntries(
      (job.metadata ?? []).slice(0, 12).map(({ name, value }) => [name, formatMetadataValue(value)]),
    );
    return {
      source: "greenhouse",
      externalId: job.id,
      url: job.absolute_url ?? null,
      title: job.title.trim(),
      company: job.company_name?.trim() || company.name,
      location: job.location?.name?.trim() || null,
      postedAt: parseDate(job.first_published ?? job.updated_at),
      description: encodedHtmlToText(job.content ?? ""),
      sourceFields: fields({
        Department: joinNonEmpty((job.departments ?? []).map((d) => d.name), ", "),
        ...metadata,
      }),
      payload: raw,
    };
  });
}

export function createGreenhouseSource(companies = companiesFor("greenhouse")): SourceAdapter {
  return createBoardSource({ source: "greenhouse", companies, url: greenhouseUrl, parse: parseGreenhouseBoard });
}
