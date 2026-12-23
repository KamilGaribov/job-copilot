import { MAX_POSTING_AGE_DAYS, NON_AZ_PLACES, PRESCREEN, US_STATE_CODES } from "@config/filters";
import { INGEST_SOURCES } from "@config/sources";
import type { JobSource } from "@/db/schema";

/*
 * The pre-screen: cheap code checks before the LLM reads a posting.
 *
 * Normalization costs money and time per posting, and most collected postings are
 * plainly not a fit: a sales role, an office job, a "US only" listing, something three
 * months old. The source's own fields say so without any model. The pre-screen rejects
 * only those certain cases. Anything it cannot decide goes on to the normalizer and the
 * hard filters, which read the full text.
 */

export interface ScreenInput {
  source: JobSource;
  title: string | null;
  location: string | null;
  sourceFields: Record<string, string>;
  postedAt: Date | null;
}

export type PrescreenReason = "stale" | "title" | "not_remote" | "location";
export type ScreenResult = { pass: true } | { pass: false; reason: PrescreenReason; detail: string };

const DAY_MS = 86_400_000;

export function postingAgeDays(postedAt: Date, now: Date): number {
  return Math.floor((now.getTime() - postedAt.getTime()) / DAY_MS);
}

/** Why a title is not an engineering role we target, or null when it may be one. */
export function titleRejection(title: string): string | null {
  if (!PRESCREEN.titleInclude.test(title)) return "not an engineering title";
  const excluded = PRESCREEN.titleExclude.find((pattern) => pattern.test(title));
  if (excluded) return `excluded by "${title.match(excluded)?.[0] ?? ""}"`;
  if (PRESCREEN.otherStack.test(title) && !PRESCREEN.targetStack.test(title)) {
    return `other stack "${title.match(PRESCREEN.otherStack)?.[0] ?? ""}"`;
  }
  return null;
}

/** Words that describe the work mode or the list, not a place. */
const LOCATION_NOISE =
  /\b(remote[\s-]?(friendly|first)?|hybrid|home[\s-]?based|travel[\s-]?required|only|select locations|all locations|in office|on[\s-]?site)\b/gi;

/**
 * The location, if it names only places that exclude Azerbaijan ("Remote - US",
 * "Canada, USA", "New York, NY; Seattle, WA"). null when it names the candidate's region,
 * an unknown place, or nothing at all: those go on to the LLM.
 */
export function locationLock(location: string | null): string | null {
  if (!location?.trim()) return null;
  if (PRESCREEN.locationFriendly.test(location)) return null;
  const parts = location
    .replace(LOCATION_NOISE, " ")
    .split(/[,;|/()\-–:]|\bor\b|\band\b/i)
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length === 0) return null;
  const isNonAz = (part: string) => NON_AZ_PLACES.has(part.toLowerCase()) || US_STATE_CODES.has(part);
  return parts.every(isNonAz) ? location : null;
}

export function prescreen(job: ScreenInput, now: Date): ScreenResult {
  if (job.postedAt) {
    const age = postingAgeDays(job.postedAt, now);
    if (age > MAX_POSTING_AGE_DAYS) return { pass: false, reason: "stale", detail: `posted ${age} days ago` };
  }

  const titleIssue = titleRejection(job.title ?? "");
  if (titleIssue) return { pass: false, reason: "title", detail: titleIssue };

  for (const field of PRESCREEN.workplaceFields) {
    const value = job.sourceFields[field];
    if (value && PRESCREEN.notRemoteValues.test(value.trim())) {
      return { pass: false, reason: "not_remote", detail: `${field}: ${value}` };
    }
  }
  // Ashby states remote-ness as its own yes/no field.
  if (job.sourceFields["Remote"] === "no") return { pass: false, reason: "not_remote", detail: "Remote: no" };

  const lock = locationLock(job.location);
  if (lock) return { pass: false, reason: "location", detail: lock };

  return { pass: true };
}

// ---------------------------------------------------------------------------
// Cross-board copies
// ---------------------------------------------------------------------------

const ATS_SOURCES: ReadonlySet<JobSource> = new Set(["greenhouse", "lever", "ashby"]);
const priority = (source: JobSource) => {
  const index = (INGEST_SOURCES as readonly string[]).indexOf(source);
  return index === -1 ? INGEST_SOURCES.length : index;
};

const keyPart = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** Same company and same title: the same job listed on several boards. */
export function crossBoardKey(job: { company: string | null; title: string | null }): string | null {
  if (!job.company?.trim() || !job.title?.trim()) return null;
  return `${keyPart(job.company)}|${keyPart(job.title)}`;
}

/**
 * Which postings to skip because another board already lists the same job. Aggregators
 * rewrite descriptions, so the ingest hash cannot link these copies; company + title can.
 *
 * - The company's own board (Greenhouse, Lever, Ashby) wins: it has the direct apply
 *   link and the richest fields. All its copies are kept, because boards publish one
 *   posting per region and the region decides eligibility.
 * - Without one, the first aggregator in INGEST_SOURCES order is kept.
 * - Pasted jobs are never skipped: the user chose them.
 *
 * Returns skipped id → kept id.
 */
export function crossBoardSkips<T extends { id: number; source: JobSource; company: string | null; title: string | null }>(
  jobs: readonly T[],
): Map<number, number> {
  const groups = new Map<string, T[]>();
  for (const job of jobs) {
    if (job.source === "manual") continue;
    const key = crossBoardKey(job);
    if (!key) continue;
    const group = groups.get(key);
    if (group) group.push(job);
    else groups.set(key, [job]);
  }

  const skips = new Map<number, number>();
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const ats = group.filter((job) => ATS_SOURCES.has(job.source));
    const ranked = [...group].sort((a, b) => priority(a.source) - priority(b.source) || a.id - b.id);
    const kept = ats[0] ?? ranked[0];
    if (!kept) continue;
    for (const job of group) {
      const keep = ats.length > 0 ? ATS_SOURCES.has(job.source) : job.id === kept.id;
      if (!keep) skips.set(job.id, kept.id);
    }
  }
  return skips;
}
