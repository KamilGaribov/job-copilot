import type { Db } from "@/db/client";
import { applyIngestPlan, loadKnownPostings, type KnownPosting } from "@/db/queries/jobs-raw";
import type { RawJob } from "@/sources/types";
import { canonicalizeUrl, contentHash } from "./dedupe";

export interface PreparedJob extends RawJob {
  canonicalUrl: string | null;
  contentHash: string;
}

/** Postgres rejects NUL characters in text and jsonb; a stray one would fail the whole batch. */
const stripNul = (text: string | null) => (text === null ? null : text.replaceAll("\u0000", ""));

export function prepareJob(job: RawJob): PreparedJob {
  const clean = {
    ...job,
    title: stripNul(job.title),
    company: stripNul(job.company),
    location: stripNul(job.location),
    description: stripNul(job.description) ?? "",
    payload: JSON.parse(JSON.stringify(job.payload ?? null).replaceAll("\\u0000", "")) as unknown,
  };
  return { ...clean, canonicalUrl: canonicalizeUrl(job.url), contentHash: contentHash(clean) };
}

const sourceKey = (source: string, externalId: string) => `${source}:${externalId}`;

export interface IngestIndex {
  bySourceKey: Map<string, { id: number; contentHash: string; originalId: number }>;
  /** Canonical URL → id of the original row (a duplicate points at its original). */
  byCanonicalUrl: Map<string, number>;
  byContentHash: Map<string, number>;
}

export function buildIngestIndex(rows: readonly KnownPosting[]): IngestIndex {
  const index: IngestIndex = { bySourceKey: new Map(), byCanonicalUrl: new Map(), byContentHash: new Map() };
  for (const row of rows) {
    const originalId = row.duplicateOfId ?? row.id;
    index.bySourceKey.set(sourceKey(row.source, row.externalId), {
      id: row.id,
      contentHash: row.contentHash,
      originalId,
    });
    if (row.canonicalUrl && !index.byCanonicalUrl.has(row.canonicalUrl)) {
      index.byCanonicalUrl.set(row.canonicalUrl, originalId);
    }
    if (!index.byContentHash.has(row.contentHash)) index.byContentHash.set(row.contentHash, originalId);
  }
  return index;
}

/** A duplicate points at a row that exists, or at an insert earlier in the same plan. */
export type DuplicateRef = { kind: "existing"; id: number } | { kind: "planned"; action: number };

export type IngestAction =
  | { kind: "insert"; job: PreparedJob; duplicateOf: DuplicateRef | null }
  | { kind: "update"; id: number; job: PreparedJob }
  | { kind: "touch"; id: number };

export interface IngestPlan {
  actions: IngestAction[];
  /** Same source id twice in one run (a board listing a posting twice). */
  repeated: number;
}

/**
 * Decide, per incoming posting, what to write. Pure: no I/O, so every dedupe rule is
 * unit-tested. Rules, in order:
 * 1. Known (source, external id): unchanged content → touch (last seen), changed → update.
 * 2. New id, but its canonical URL or content hash belongs to a known posting → insert as
 *    a duplicate of that posting's original.
 * 3. Same check against postings planned earlier in this run.
 * 4. Otherwise a new original.
 */
export function planIngest(jobs: readonly PreparedJob[], index: IngestIndex): IngestPlan {
  const actions: IngestAction[] = [];
  const seenKeys = new Set<string>();
  const plannedByUrl = new Map<string, DuplicateRef>();
  const plannedByHash = new Map<string, DuplicateRef>();
  let repeated = 0;

  const remember = (job: PreparedJob, ref: DuplicateRef) => {
    if (job.canonicalUrl && !plannedByUrl.has(job.canonicalUrl)) plannedByUrl.set(job.canonicalUrl, ref);
    if (!plannedByHash.has(job.contentHash)) plannedByHash.set(job.contentHash, ref);
  };

  for (const job of jobs) {
    const key = sourceKey(job.source, job.externalId);
    if (seenKeys.has(key)) {
      repeated += 1;
      continue;
    }
    seenKeys.add(key);

    const known = index.bySourceKey.get(key);
    if (known) {
      actions.push(known.contentHash === job.contentHash ? { kind: "touch", id: known.id } : { kind: "update", id: known.id, job });
      remember(job, { kind: "existing", id: known.originalId });
      continue;
    }

    const existingId =
      (job.canonicalUrl ? index.byCanonicalUrl.get(job.canonicalUrl) : undefined) ?? index.byContentHash.get(job.contentHash);
    const plannedRef = (job.canonicalUrl ? plannedByUrl.get(job.canonicalUrl) : undefined) ?? plannedByHash.get(job.contentHash);
    const duplicateOf: DuplicateRef | null =
      existingId !== undefined ? { kind: "existing", id: existingId } : (plannedRef ?? null);

    actions.push({ kind: "insert", job, duplicateOf });
    if (!duplicateOf) remember(job, { kind: "planned", action: actions.length - 1 });
  }
  return { actions, repeated };
}

export interface IngestCounts {
  received: number;
  inserted: number;
  duplicates: number;
  updated: number;
  unchanged: number;
  repeated: number;
}

export function countPlan(plan: IngestPlan, received: number): IngestCounts {
  const counts: IngestCounts = { received, inserted: 0, duplicates: 0, updated: 0, unchanged: 0, repeated: plan.repeated };
  for (const action of plan.actions) {
    if (action.kind === "insert") counts[action.duplicateOf ? "duplicates" : "inserted"] += 1;
    else if (action.kind === "update") counts.updated += 1;
    else counts.unchanged += 1;
  }
  return counts;
}

/**
 * Store fetched postings. Loads the dedupe keys of every known posting (a few small
 * columns per row: fine for tens of thousands of rows), plans in memory, then writes
 * in one transaction, so a failed run leaves the table as it was.
 */
export async function ingestJobs(db: Db, jobs: readonly RawJob[], options: { dryRun?: boolean } = {}): Promise<IngestCounts> {
  const prepared = jobs.map(prepareJob);
  const plan = planIngest(prepared, buildIngestIndex(await loadKnownPostings(db)));
  if (!options.dryRun) await applyIngestPlan(db, plan);
  return countPlan(plan, jobs.length);
}
