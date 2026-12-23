import { z } from "zod";
import type { HoursFit } from "@/schemas/job";
import type { Db } from "@/db/client";
import { findExistingPosting, getJobSummary, loadRawForNormalize } from "@/db/queries/jobs";
import { insertRawPosting } from "@/db/queries/jobs-raw";
import type { LlmClient } from "@/llm/client";
import { prepareJob, type PreparedJob } from "./ingest";
import { normalizeAndSave } from "./process";

/*
 * "Paste a job" (/jobs/new): a posting found by hand on a site we never fetch
 * (Djinni, JustJoin.it, LinkedIn). Only the pasted text is used; the URL is stored as
 * a link and a dedupe key, and is never requested.
 */

const isHttpUrl = (value: string) => {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
};

export const ManualJobInputSchema = z.object({
  text: z
    .string()
    .trim()
    .min(200, "Paste the whole posting: at least 200 characters.")
    .max(60_000, "That is longer than any real posting (60,000 characters). Paste only the job description."),
  url: z
    .string()
    .trim()
    .max(2_000)
    .refine((value) => value === "" || isHttpUrl(value), "The link must start with http:// or https://."),
  title: z.string().trim().max(300),
  company: z.string().trim().max(200),
});
export type ManualJobInput = z.infer<typeof ManualJobInputSchema>;

/** Tidy pasted text: unify line breaks, drop trailing spaces, at most one blank line in a row. */
export function cleanPastedText(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t\u00a0]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function buildManualRawJob(input: ManualJobInput, pastedAt: Date): PreparedJob {
  const description = cleanPastedText(input.text);
  const prepared = prepareJob({
    source: "manual",
    externalId: "pending",
    url: input.url || null,
    title: input.title || null,
    company: input.company || null,
    location: null,
    postedAt: null,
    description,
    sourceFields: {},
    payload: { pastedAt: pastedAt.toISOString(), url: input.url || null },
  });
  // The text itself is the identity of a pasted posting: the same text pasted twice is one job.
  return { ...prepared, externalId: `paste-${prepared.contentHash.slice(0, 20)}` };
}

export type AddManualJobResult = {
  /** created: new posting; existing: already stored (pasted before, or collected from a board). */
  status: "created" | "existing";
  jobId: number;
  title: string;
  company: string | null;
  passed: boolean;
  reasons: string[];
  warnings: string[];
  hoursFit: HoursFit | null;
  costUsd: number;
};

export async function addManualJob(
  input: ManualJobInput,
  deps: { db: Db; llm: LlmClient },
  now: Date = new Date(),
): Promise<AddManualJobResult> {
  const prepared = buildManualRawJob(input, now);
  const existing = await findExistingPosting(deps.db, prepared);

  if (existing?.jobId) {
    const job = await getJobSummary(deps.db, existing.jobId);
    if (job) {
      return {
        status: "existing",
        jobId: job.id,
        title: job.title,
        company: job.company,
        passed: job.hardFilterPassed ?? false,
        reasons: job.hardFilterReasons,
        warnings: job.filterWarnings,
        hoursFit: job.hoursFit,
        costUsd: 0,
      };
    }
  }

  // Already collected but never normalized (the pre-screen skipped it): the user chose it, so process it now.
  const rawId = existing?.rawId ?? (await insertRawPosting(deps.db, prepared));
  const [raw] = await loadRawForNormalize(deps.db, [rawId]);
  if (!raw) throw new Error(`Posting ${rawId} disappeared while processing`);

  const processed = await normalizeAndSave(raw, deps, { now, runTag: "paste" });
  return {
    status: existing ? "existing" : "created",
    jobId: processed.jobId,
    title: processed.title,
    company: processed.company,
    passed: processed.filter.passed,
    reasons: processed.filter.reasons,
    warnings: [...processed.normalizeWarnings, ...processed.filter.warnings],
    hoursFit: processed.filter.hoursFit,
    costUsd: processed.costUsd,
  };
}
