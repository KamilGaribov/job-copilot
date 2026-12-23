import { z } from "zod";
import type { ParseIssue, ParseResult, RawJob } from "./types";

/**
 * Validate a list of source items one by one. A single odd item (a field that changed
 * type, a missing title) is reported and skipped; it does not throw away the board.
 * `toJob` returns null for items that are valid but not wanted (an unlisted posting).
 */
export function parseItems<T>(
  items: readonly unknown[],
  schema: z.ZodType<T>,
  toJob: (item: T, raw: unknown) => RawJob | null,
): ParseResult {
  const jobs: RawJob[] = [];
  const invalid: ParseIssue[] = [];
  for (const raw of items) {
    const parsed = schema.safeParse(raw);
    if (!parsed.success) {
      // Field paths and expectations only: never the posting's content.
      invalid.push({ externalId: idOf(raw), message: z.prettifyError(parsed.error) });
      continue;
    }
    const job = toJob(parsed.data, raw);
    if (job) jobs.push(job);
  }
  return { jobs, invalid };
}

/** Parse the outer envelope; a wrong envelope means the whole response is unusable. */
export function parseEnvelope<T>(schema: z.ZodType<T>, body: unknown, what: string): T {
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new Error(`Unexpected ${what} response: ${z.prettifyError(parsed.error)}`);
  return parsed.data;
}

function idOf(raw: unknown): string | null {
  if (typeof raw !== "object" || raw === null || !("id" in raw)) return null;
  const id = raw.id;
  return typeof id === "string" || typeof id === "number" ? String(id) : null;
}

/** Ids arrive as numbers from some APIs and strings from others. */
export const SourceId = z.union([z.string().min(1), z.number()]).transform(String);

/** ISO strings (with or without offset) or epoch milliseconds. A timestamp without an offset is read as UTC. */
export function parseDate(value: string | number | null | undefined): Date | null {
  if (value === null || value === undefined || value === "") return null;
  let input: string | number = value;
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(value)) input = `${value}Z`;
  const date = new Date(input);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Build the labelled source fields, dropping empty values. */
export function fields(entries: Record<string, string | number | boolean | null | undefined>): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [label, value] of Object.entries(entries)) {
    if (value === null || value === undefined) continue;
    const text = typeof value === "boolean" ? (value ? "yes" : "no") : String(value).trim();
    if (text) result[label] = text.length > 300 ? `${text.slice(0, 299)}…` : text;
  }
  return result;
}

export function joinNonEmpty(values: readonly (string | null | undefined)[], separator: string): string | null {
  const kept = values.map((value) => value?.trim()).filter((value): value is string => Boolean(value));
  return kept.length > 0 ? [...new Set(kept)].join(separator) : null;
}

/** Epoch seconds (Himalayas, Remote OK) as a Date. */
export function parseEpochSeconds(value: number | string | null | undefined): Date | null {
  const seconds = typeof value === "string" ? Number(value) : value;
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds <= 0) return null;
  return new Date(seconds * 1000);
}

/** "120,000–150,000 USD (annual)"; null when no amount is stated. Zero means "not stated" on some boards. */
export function formatSalaryRange(
  min: number | string | null | undefined,
  max: number | string | null | undefined,
  currency?: string | null,
  period?: string | null,
): string | null {
  const amounts = [min, max]
    .map((value) => (value === null || value === undefined || value === "" ? null : Number(value)))
    .filter((value): value is number => value !== null && Number.isFinite(value) && value > 0);
  if (amounts.length === 0) return null;
  const range = [...new Set(amounts)].map((value) => value.toLocaleString("en-US")).join("–");
  return [range, currency?.trim(), period?.trim() ? `(${period.trim()})` : null].filter(Boolean).join(" ");
}

/**
 * A country list as short text. Long lists ("open to 140 countries") are summarized,
 * but say whether they include the country we care about.
 */
export function summarizeCountries(countries: readonly string[], highlight: string, maxListed = 8): string {
  if (countries.length === 0) return "Worldwide";
  if (countries.length <= maxListed) return countries.join(", ");
  const included = countries.some((country) => country.toLowerCase() === highlight.toLowerCase());
  return `${countries.length} countries${included ? `, including ${highlight}` : `, not including ${highlight}`}`;
}

/** UTC offsets where candidates must be located, as a readable range. */
export function formatUtcOffsets(offsets: readonly number[]): string | null {
  if (offsets.length === 0) return null;
  const sorted = [...offsets].sort((a, b) => a - b);
  const label = (offset: number) => `UTC${offset >= 0 ? "+" : "−"}${Math.abs(offset)}`;
  const first = sorted[0] as number;
  const last = sorted[sorted.length - 1] as number;
  return first === last ? label(first) : `${label(first)} to ${label(last)}`;
}

/*
 * Undo text that was UTF-8, decoded as Latin-1 and encoded again: "’" arrives as "â" plus
 * two C1 control characters. Remote OK's API serves its text like this. Only runs that form
 * a valid UTF-8 byte sequence are decoded back, and only in text that contains C1 controls
 * (which never appear in real prose), so clean text passes through unchanged.
 */
const MOJIBAKE_RUN = /[Â-ß][\u0080-¿]|[à-ï][\u0080-¿]{2}|[ð-ô][\u0080-¿]{3}/g;
const strictUtf8 = new TextDecoder("utf-8", { fatal: true });

export function repairMojibake(text: string): string {
  if (!/[\u0080-\u009f]/.test(text)) return text;
  return text.replace(MOJIBAKE_RUN, (run) => {
    try {
      return strictUtf8.decode(Uint8Array.from(run, (char) => char.charCodeAt(0)));
    } catch {
      return run;
    }
  });
}
