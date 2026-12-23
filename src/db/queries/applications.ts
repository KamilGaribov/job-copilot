import { asc, desc, eq, sql, type SQL } from "drizzle-orm";
import { FOLLOW_UP_AFTER_DAYS, FOLLOW_UP_STATUSES } from "@config/applications";
import { CANDIDATE } from "@config/filters";
import type { Db } from "@/db/client";
import { applications, applicationStatusEnum, jobs, type JobSource } from "@/db/schema";
import type { Verdict } from "@/pipeline/score";
import { StoredCoverLetterSchema, type StoredCoverLetter } from "@/schemas/cover-letter";

/*
 * Applications: one row per job the candidate shortlisted, applied to or wrote a letter for.
 *
 * Dates: follow_up_at is a calendar date in the candidate's time zone (Baku). "Today" and
 * "due" are computed by the database clock in that zone, so render code never reads the
 * time and a follow-up is due on the right day whatever the server's time zone is.
 */

export const APPLICATION_STATUSES = applicationStatusEnum.enumValues;
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];

export function isApplicationStatus(value: unknown): value is ApplicationStatus {
  return typeof value === "string" && (APPLICATION_STATUSES as readonly string[]).includes(value);
}

/** Statuses that mean the candidate has applied. */
const APPLIED_STATUSES: readonly ApplicationStatus[] = ["applied", "interview", "offer", "rejected"];

const today = sql`(now() at time zone ${CANDIDATE.timeZone})::date`;
const defaultFollowUp = sql`(now() at time zone ${CANDIDATE.timeZone})::date + ${FOLLOW_UP_AFTER_DAYS}::int`;
const followUpStatuses = sql.join(
  FOLLOW_UP_STATUSES.map((status) => sql`${status}`),
  sql`, `,
);
/** A follow-up is due on its date and every day after, while the application is still open. */
const followUpDue = sql<boolean>`coalesce(${applications.followUpAt} <= ${today} and ${applications.status}::text in (${followUpStatuses}), false)`;

/**
 * The column changes a status implies. Shortlisted clears the applied date and the
 * follow-up (it is the "not applied yet" state); applying sets both if they are unset,
 * so a status change never moves a date the candidate picked.
 */
function statusChanges(status: ApplicationStatus) {
  if (status === "shortlisted") return { appliedAt: sql`null`, followUpAt: sql`null` };
  const changes: { appliedAt?: SQL; followUpAt?: SQL } = {};
  if (APPLIED_STATUSES.includes(status)) changes.appliedAt = sql`coalesce(${applications.appliedAt}, now())`;
  if (status === "applied") changes.followUpAt = sql`coalesce(${applications.followUpAt}, ${defaultFollowUp})`;
  return changes;
}

function insertValues(jobId: number, status: ApplicationStatus) {
  return {
    jobId,
    status,
    appliedAt: APPLIED_STATUSES.includes(status) ? sql`now()` : null,
    followUpAt: status === "applied" ? defaultFollowUp : null,
  };
}

/** Set the status, creating the application if the job has none. */
export async function setApplicationStatus(db: Db, jobId: number, status: ApplicationStatus): Promise<void> {
  await db
    .insert(applications)
    .values(insertValues(jobId, status))
    .onConflictDoUpdate({ target: applications.jobId, set: { status, ...statusChanges(status), updatedAt: sql`now()` } });
}

/**
 * Opening the posting link means applying, for this candidate. Creates the application as
 * applied, or moves a shortlisted one to applied. A later status (interview, offer...) is
 * left alone: opening the posting again is not news.
 */
export async function markAppliedFromOpen(db: Db, jobId: number): Promise<void> {
  await db
    .insert(applications)
    .values(insertValues(jobId, "applied"))
    .onConflictDoUpdate({
      target: applications.jobId,
      set: { status: "applied", ...statusChanges("applied"), updatedAt: sql`now()` },
      setWhere: eq(applications.status, "shortlisted"),
    });
}

/**
 * Undo an "opened" mark (a posting opened by mistake). The job loses its mark; an
 * application that is "applied" goes back to shortlisted, or is removed when it holds
 * nothing the candidate wrote or paid for (no letter, no notes).
 */
export async function undoOpened(db: Db, jobId: number): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.update(jobs).set({ openedAt: null }).where(eq(jobs.id, jobId));
    const [row] = await tx
      .select({ status: applications.status, notes: applications.notes, hasLetter: sql<boolean>`${applications.coverLetter} is not null` })
      .from(applications)
      .where(eq(applications.jobId, jobId));
    if (!row || row.status !== "applied") return;
    if (!row.hasLetter && !row.notes?.trim()) {
      await tx.delete(applications).where(eq(applications.jobId, jobId));
    } else {
      await tx
        .update(applications)
        .set({ status: "shortlisted", appliedAt: null, followUpAt: null })
        .where(eq(applications.jobId, jobId));
    }
  });
}

/** Set or clear the follow-up date (YYYY-MM-DD). Returns false when the job has no application. */
export async function setFollowUp(db: Db, jobId: number, date: string | null): Promise<boolean> {
  const updated = await db
    .update(applications)
    .set({ followUpAt: date })
    .where(eq(applications.jobId, jobId))
    .returning({ id: applications.id });
  return updated.length > 0;
}

/** After following up: the next follow-up is FOLLOW_UP_AFTER_DAYS from today. */
export async function pushFollowUp(db: Db, jobId: number): Promise<boolean> {
  const updated = await db
    .update(applications)
    .set({ followUpAt: defaultFollowUp })
    .where(eq(applications.jobId, jobId))
    .returning({ id: applications.id });
  return updated.length > 0;
}

/** Save notes, creating a shortlisted application if the job has none. */
export async function saveNotes(db: Db, jobId: number, notes: string | null): Promise<void> {
  await db
    .insert(applications)
    .values({ jobId, status: "shortlisted", notes })
    .onConflictDoUpdate({ target: applications.jobId, set: { notes, updatedAt: sql`now()` } });
}

/** Save a generated letter, creating a shortlisted application if the job has none. */
export async function saveCoverLetter(db: Db, jobId: number, letter: StoredCoverLetter): Promise<void> {
  await db
    .insert(applications)
    .values({ jobId, status: "shortlisted", coverLetter: letter })
    .onConflictDoUpdate({ target: applications.jobId, set: { coverLetter: letter, updatedAt: sql`now()` } });
}

/** A stored letter, or null when there is none or it no longer matches the schema. */
function parseLetter(value: unknown): StoredCoverLetter | null {
  if (value === null || value === undefined) return null;
  const parsed = StoredCoverLetterSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export interface ApplicationView {
  status: ApplicationStatus;
  appliedAt: Date | null;
  followUpAt: string | null;
  followUpDue: boolean;
  notes: string | null;
  coverLetter: StoredCoverLetter | null;
  updatedAt: Date;
}

export async function getApplication(db: Db, jobId: number): Promise<ApplicationView | null> {
  const [row] = await db
    .select({
      status: applications.status,
      appliedAt: applications.appliedAt,
      followUpAt: applications.followUpAt,
      followUpDue,
      notes: applications.notes,
      coverLetter: applications.coverLetter,
      updatedAt: applications.updatedAt,
    })
    .from(applications)
    .where(eq(applications.jobId, jobId));
  return row ? { ...row, coverLetter: parseLetter(row.coverLetter) } : null;
}

// ---------------------------------------------------------------------------
// /tracker and the dashboard
// ---------------------------------------------------------------------------

export interface TrackerRow {
  jobId: number;
  title: string;
  company: string | null;
  source: JobSource;
  url: string | null;
  openedAt: Date | null;
  score: number | null;
  verdict: Verdict | null;
  status: ApplicationStatus;
  appliedAt: Date | null;
  followUpAt: string | null;
  followUpDue: boolean;
  /** Days from today (Baku) to the follow-up date; negative when overdue. */
  followUpInDays: number | null;
  hasCoverLetter: boolean;
  notes: string | null;
  updatedAt: Date;
}

/** Every application: due follow-ups first, then the nearest follow-up, then the most recent change. */
export async function listApplications(db: Db): Promise<TrackerRow[]> {
  return db
    .select({
      jobId: jobs.id,
      title: jobs.title,
      company: jobs.company,
      source: jobs.source,
      url: jobs.url,
      openedAt: jobs.openedAt,
      score: jobs.score,
      verdict: jobs.verdict,
      status: applications.status,
      appliedAt: applications.appliedAt,
      followUpAt: applications.followUpAt,
      followUpDue,
      followUpInDays: sql<number | null>`(${applications.followUpAt} - ${today})::int`,
      hasCoverLetter: sql<boolean>`${applications.coverLetter} is not null`,
      notes: applications.notes,
      updatedAt: applications.updatedAt,
    })
    .from(applications)
    .innerJoin(jobs, eq(jobs.id, applications.jobId))
    .orderBy(desc(followUpDue), sql`${applications.followUpAt} asc nulls last`, desc(applications.updatedAt), asc(jobs.id));
}

export type TrackerCounts = Record<ApplicationStatus, number> & { followUpsDue: number };

export async function getTrackerCounts(db: Db): Promise<TrackerCounts> {
  const rows = await db
    .select({ status: applications.status, count: sql<number>`count(*)::int`, due: sql<number>`(count(*) filter (where ${followUpDue}))::int` })
    .from(applications)
    .groupBy(applications.status);
  const counts = Object.fromEntries(APPLICATION_STATUSES.map((status) => [status, 0])) as TrackerCounts;
  counts.followUpsDue = 0;
  for (const row of rows) {
    counts[row.status] = row.count;
    counts.followUpsDue += row.due;
  }
  return counts;
}

