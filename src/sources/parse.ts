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
