import { and, asc, desc, eq, ilike, inArray, isNotNull, isNull, or, sql, type SQL } from "drizzle-orm";
import type { Db } from "@/db/client";
import { COVER_LETTER_MENTION_PATTERN } from "@config/applications";
import { applications, jobs, jobsRaw, llmCalls, scores, type JobSource } from "@/db/schema";
import type { DimensionScores, ScoreReason, Verdict } from "@/pipeline/score";
import type { ApplicationStatus } from "./applications";
import type { HoursFit, NormalizedJob } from "@/schemas/job";
import { prefilterRank } from "./scoring";

// ---------------------------------------------------------------------------
// Processing
// ---------------------------------------------------------------------------

/** A raw posting the processing step may normalize, with the state of its job row. */
export interface ProcessCandidate {
  rawId: number;
  source: JobSource;
  title: string | null;
  company: string | null;
  location: string | null;
  sourceFields: Record<string, string>;
  postedAt: Date | null;
  contentUpdatedAt: Date;
  jobId: number | null;
  normalizedAt: Date | null;
  normalizePromptVersion: string | null;
  /** Description plus source fields, in characters: for the cost estimate. */
  postingChars: number;
}

/**
 * Originals (not duplicates) posted within the age limit, or with no date. Descriptions
 * are left out: planning needs only the short fields, and most candidates are screened out.
 */
export async function loadProcessCandidates(db: Db, maxAgeDays: number): Promise<ProcessCandidate[]> {
  return db
    .select({
      rawId: jobsRaw.id,
      source: jobsRaw.source,
      title: jobsRaw.title,
      company: jobsRaw.company,
      location: jobsRaw.location,
      sourceFields: jobsRaw.sourceFields,
      postedAt: jobsRaw.postedAt,
      contentUpdatedAt: jobsRaw.contentUpdatedAt,
      jobId: jobs.id,
      normalizedAt: jobs.normalizedAt,
      normalizePromptVersion: jobs.normalizePromptVersion,
      postingChars: sql<number>`length(${jobsRaw.description}) + length(${jobsRaw.sourceFields}::text)`.mapWith(Number),
    })
    .from(jobsRaw)
    .leftJoin(jobs, eq(jobs.rawId, jobsRaw.id))
    .where(
      and(
        isNull(jobsRaw.duplicateOfId),
        or(isNull(jobsRaw.postedAt), sql`${jobsRaw.postedAt} >= now() - make_interval(days => ${maxAgeDays})`),
      ),
    )
    .orderBy(desc(jobsRaw.postedAt), desc(jobsRaw.id));
}

export interface RawForNormalize {
  rawId: number;
  source: JobSource;
  url: string | null;
  title: string | null;
  company: string | null;
  location: string | null;
  postedAt: Date | null;
  sourceFields: Record<string, string>;
  description: string;
}

export async function loadRawForNormalize(db: Db, rawIds: readonly number[]): Promise<RawForNormalize[]> {
  if (rawIds.length === 0) return [];
  return db
    .select({
      rawId: jobsRaw.id,
      source: jobsRaw.source,
      url: jobsRaw.url,
      title: jobsRaw.title,
      company: jobsRaw.company,
      location: jobsRaw.location,
      postedAt: jobsRaw.postedAt,
      sourceFields: jobsRaw.sourceFields,
      description: jobsRaw.description,
    })
    .from(jobsRaw)
    .where(inArray(jobsRaw.id, [...rawIds]));
}

export interface FilterColumns {
  hardFilterPassed: boolean;
  hardFilterReasons: string[];
  filterWarnings: string[];
  hoursFit: HoursFit;
  salaryUsdHourlyMin: number | null;
  salaryUsdHourlyMax: number | null;
  status: "normalized" | "filtered_out";
}

export interface NormalizedJobRow extends FilterColumns {
  rawId: number;
  source: JobSource;
  url: string | null;
  postedAt: Date | null;
  description: string;
  normalized: NormalizedJob;
  normalizeWarnings: string[];
  normalizeModel: string;
  normalizePromptVersion: string;
}

/** Insert or replace the job row for a raw posting. Returns the job id. */
export async function saveNormalizedJob(db: Db, row: NormalizedJobRow): Promise<number> {
  const n = row.normalized;
  const values = {
    rawId: row.rawId,
    source: row.source,
    url: row.url,
    postedAt: row.postedAt,
    title: n.title,
    company: n.company,
    seniority: n.seniority,
    remote: n.remote,
    locationRestrictions: n.locationRestrictions,
    timezoneConstraint: n.timezoneConstraint,
    employmentType: n.employmentType,
    salaryMin: n.salaryMin,
    salaryMax: n.salaryMax,
    salaryCurrency: n.salaryCurrency,
    salaryPeriod: n.salaryPeriod,
    mustHaveSkills: n.mustHaveSkills,
    niceToHaveSkills: n.niceToHaveSkills,
    aiRelated: n.aiRelated,
    summary: n.summary,
    description: row.description,
    normalized: n,
    normalizeWarnings: row.normalizeWarnings,
    normalizeModel: row.normalizeModel,
    normalizePromptVersion: row.normalizePromptVersion,
    normalizedAt: sql`now()`,
    hardFilterPassed: row.hardFilterPassed,
    hardFilterReasons: row.hardFilterReasons,
    filterWarnings: row.filterWarnings,
    hoursFit: row.hoursFit,
    salaryUsdHourlyMin: row.salaryUsdHourlyMin,
    salaryUsdHourlyMax: row.salaryUsdHourlyMax,
    status: row.status,
    // New facts mean a new embedding input: the prefilter re-embeds and re-ranks the job.
    // An earlier score stays visible until the job is scored again (scored_at < normalized_at).
    embedding: null,
    similarityMax: null,
    similarityMean: null,
  };
  // Everything but the key is replaced on conflict.
  const updates: Omit<typeof values, "rawId"> & { rawId?: number } = { ...values };
  delete updates.rawId;
  const [saved] = await db
    .insert(jobs)
    .values(values)
    .onConflictDoUpdate({ target: jobs.rawId, set: updates })
    .returning({ id: jobs.id });
  if (!saved) throw new Error(`Saving the job for raw posting ${row.rawId} returned no row`);
  return saved.id;
}

/** Attach an llm_calls row to the job it produced, once the job has an id. */
export async function linkLlmCall(db: Db, llmCallId: number | null, jobId: number): Promise<void> {
  if (llmCallId === null) return;
  await db.update(llmCalls).set({ jobId }).where(eq(llmCalls.id, llmCallId));
}

export interface JobForRefilter extends FilterColumns {
  id: number;
  normalized: NormalizedJob;
  postedAt: Date | null;
}

export async function loadJobsForRefilter(db: Db): Promise<JobForRefilter[]> {
  const rows = await db
    .select({
      id: jobs.id,
      normalized: jobs.normalized,
      postedAt: jobs.postedAt,
      hardFilterPassed: jobs.hardFilterPassed,
      hardFilterReasons: jobs.hardFilterReasons,
      filterWarnings: jobs.filterWarnings,
      hoursFit: jobs.hoursFit,
      salaryUsdHourlyMin: jobs.salaryUsdHourlyMin,
      salaryUsdHourlyMax: jobs.salaryUsdHourlyMax,
      status: jobs.status,
    })
    .from(jobs)
    // Scored jobs keep their status; their filter columns are still refreshed.
    .where(inArray(jobs.status, ["normalized", "filtered_out", "scored"]));
  return rows.map((row) => ({
    ...row,
    hardFilterPassed: row.hardFilterPassed ?? false,
    hoursFit: row.hoursFit ?? "not_stated",
    status: row.status === "filtered_out" ? "filtered_out" : "normalized",
  }));
}

export async function saveFilterResults(db: Db, updates: readonly ({ id: number } & FilterColumns)[]): Promise<void> {
  if (updates.length === 0) return;
  await db.transaction(async (tx) => {
    for (const { id, status, ...columns } of updates) {
      await tx
        .update(jobs)
        .set({
          ...columns,
          // A scored job that still passes stays "scored"; one that now fails is filtered out.
          status: status === "filtered_out" ? "filtered_out" : sql`case when ${jobs.status} = 'scored' then 'scored'::job_status else 'normalized'::job_status end`,
        })
        .where(eq(jobs.id, id));
    }
  });
}

// ---------------------------------------------------------------------------
// Manual postings
// ---------------------------------------------------------------------------

/** An existing posting with the same canonical URL or content, and its job row if any. */
export async function findExistingPosting(
  db: Db,
  keys: { canonicalUrl: string | null; contentHash: string },
): Promise<{ rawId: number; jobId: number | null } | null> {
  const matches = [eq(jobsRaw.contentHash, keys.contentHash)];
  if (keys.canonicalUrl) matches.push(eq(jobsRaw.canonicalUrl, keys.canonicalUrl));
  const [row] = await db
    .select({ rawId: jobsRaw.id, duplicateOfId: jobsRaw.duplicateOfId, jobId: jobs.id })
    .from(jobsRaw)
    .leftJoin(jobs, eq(jobs.rawId, jobsRaw.id))
    .where(or(...matches))
    .orderBy(asc(jobsRaw.id))
    .limit(1);
  if (!row) return null;
  if (row.duplicateOfId !== null) {
    // Point at the original posting, which is the one that gets processed.
    const [original] = await db
      .select({ rawId: jobsRaw.id, jobId: jobs.id })
      .from(jobsRaw)
      .leftJoin(jobs, eq(jobs.rawId, jobsRaw.id))
      .where(eq(jobsRaw.id, row.duplicateOfId));
    if (original) return original;
  }
  return { rawId: row.rawId, jobId: row.jobId };
}

// ---------------------------------------------------------------------------
// The /jobs list and dashboard
// ---------------------------------------------------------------------------

export const JOB_LIST_VIEWS = ["passed", "filtered", "all"] as const;
export type JobListView = (typeof JOB_LIST_VIEWS)[number];
export const VERDICT_FILTERS = ["strong", "possible", "weak", "unscored"] as const;
export type VerdictFilter = (typeof VERDICT_FILTERS)[number];
export const OPENED_FILTERS = ["not_opened", "opened"] as const;
export type OpenedFilter = (typeof OPENED_FILTERS)[number];
export const JOB_SORTS = ["match", "newest"] as const;
export type JobSort = (typeof JOB_SORTS)[number];

export interface JobListQuery {
  view: JobListView;
  source: JobSource | null;
  hours: HoursFit | null;
  verdict: VerdictFilter | null;
  opened: OpenedFilter | null;
  aiOnly: boolean;
  search: string | null;
  sort: JobSort;
  maxAgeDays: number;
  page: number;
  pageSize: number;
}

export interface JobListItem {
  id: number;
  source: JobSource;
  url: string | null;
  title: string;
  company: string | null;
  seniority: string;
  locationRestrictions: string | null;
  timezoneConstraint: string | null;
  employmentType: string | null;
  salaryMin: number | null;
  salaryMax: number | null;
  salaryCurrency: string | null;
  salaryPeriod: string | null;
  salaryUsdHourlyMin: number | null;
  salaryUsdHourlyMax: number | null;
  aiRelated: boolean;
  summary: string | null;
  mustHaveSkills: string[];
  hoursFit: HoursFit | null;
  hardFilterPassed: boolean | null;
  hardFilterReasons: string[];
  filterWarnings: string[];
  normalizeWarnings: string[];
  score: number | null;
  verdict: Verdict | null;
  /** Normalized again since the last score: the score may be out of date. */
  scoreStale: boolean;
  openedAt: Date | null;
  /** Status in the tracker, or null when the job has no application. */
  applicationStatus: ApplicationStatus | null;
  /** The posting mentions a cover letter or motivation letter (config/applications.ts). */
  mentionsCoverLetter: boolean;
  /** Age in whole days, computed by the database clock (render code must not read the time). */
  ageDays: number | null;
}

/** Postgres regex match, case-insensitive; the same pattern works in JavaScript. */
const mentionsCoverLetter = sql<boolean>`coalesce(${jobs.description} ~* ${COVER_LETTER_MENTION_PATTERN}, false)`;

/** Best hours fit first, as config and the user asked: flexible, then not stated, then a fitting schedule. */
const hoursRank = sql`array_position(array['flexible','not_stated','unclear','in_window','out_of_window']::hours_fit[], ${jobs.hoursFit})`;

/**
 * Best match first: scored jobs by score, then unscored ones by the embedding prefilter
 * rank, then the hours ranking and freshness as tie-breakers.
 */
const matchOrder = [
  sql`${jobs.score} desc nulls last`,
  sql`${prefilterRank} desc nulls last`,
  asc(hoursRank),
  sql`${jobs.postedAt} desc nulls first`,
  desc(jobs.id),
];
const newestOrder = [sql`${jobs.postedAt} desc nulls last`, desc(jobs.id)];

export async function listJobs(db: Db, query: JobListQuery): Promise<{ rows: JobListItem[]; total: number }> {
  const conditions: SQL[] = [
    or(isNull(jobs.postedAt), sql`${jobs.postedAt} >= now() - make_interval(days => ${query.maxAgeDays})`) as SQL,
  ];
  if (query.view === "passed") conditions.push(eq(jobs.hardFilterPassed, true));
  if (query.view === "filtered") conditions.push(eq(jobs.hardFilterPassed, false));
  if (query.source) conditions.push(eq(jobs.source, query.source));
  if (query.hours) conditions.push(eq(jobs.hoursFit, query.hours));
  if (query.verdict === "unscored") conditions.push(isNull(jobs.verdict));
  else if (query.verdict) conditions.push(eq(jobs.verdict, query.verdict));
  if (query.opened === "opened") conditions.push(isNotNull(jobs.openedAt));
  if (query.opened === "not_opened") conditions.push(isNull(jobs.openedAt));
  if (query.aiOnly) conditions.push(eq(jobs.aiRelated, true));
  if (query.search) {
    const pattern = `%${query.search.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
    conditions.push(or(ilike(jobs.title, pattern), ilike(jobs.company, pattern)) as SQL);
  }
  const where = and(...conditions);

  const [rows, [count]] = await Promise.all([
    db
      .select({
        id: jobs.id,
        source: jobs.source,
        url: jobs.url,
        title: jobs.title,
        company: jobs.company,
        seniority: jobs.seniority,
        locationRestrictions: jobs.locationRestrictions,
        timezoneConstraint: jobs.timezoneConstraint,
        employmentType: jobs.employmentType,
        salaryMin: jobs.salaryMin,
        salaryMax: jobs.salaryMax,
        salaryCurrency: jobs.salaryCurrency,
        salaryPeriod: jobs.salaryPeriod,
        salaryUsdHourlyMin: jobs.salaryUsdHourlyMin,
        salaryUsdHourlyMax: jobs.salaryUsdHourlyMax,
        aiRelated: jobs.aiRelated,
        summary: jobs.summary,
        mustHaveSkills: jobs.mustHaveSkills,
        hoursFit: jobs.hoursFit,
        hardFilterPassed: jobs.hardFilterPassed,
        hardFilterReasons: jobs.hardFilterReasons,
        filterWarnings: jobs.filterWarnings,
        normalizeWarnings: jobs.normalizeWarnings,
        score: jobs.score,
        verdict: jobs.verdict,
        scoreStale: sql<boolean>`coalesce(${jobs.scoredAt} < ${jobs.normalizedAt}, false)`,
        openedAt: jobs.openedAt,
        applicationStatus: applications.status,
        mentionsCoverLetter,
        ageDays: sql<number | null>`floor(extract(epoch from now() - ${jobs.postedAt}) / 86400)::int`,
      })
      .from(jobs)
      .leftJoin(applications, eq(applications.jobId, jobs.id))
      .where(where)
      .orderBy(...(query.sort === "newest" ? newestOrder : matchOrder))
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize),
    db.select({ total: sql<number>`count(*)::int` }).from(jobs).where(where),
  ]);
  return { rows, total: count?.total ?? 0 };
}

export interface JobCounts {
  normalized: number;
  passed: number;
  filteredOut: number;
  flexible: number;
  manual: number;
  scored: number;
  strong: number;
  possible: number;
  opened: number;
  /** Strong matches whose score was written today (Baku). */
  strongToday: number;
}

export async function getJobCounts(db: Db, maxAgeDays: number): Promise<JobCounts> {
  const [row] = await db
    .select({
      normalized: sql<number>`count(*)::int`,
      passed: sql<number>`(count(*) filter (where ${jobs.hardFilterPassed}))::int`,
      filteredOut: sql<number>`(count(*) filter (where not ${jobs.hardFilterPassed}))::int`,
      flexible: sql<number>`(count(*) filter (where ${jobs.hardFilterPassed} and ${jobs.hoursFit} = 'flexible'))::int`,
      manual: sql<number>`(count(*) filter (where ${jobs.source} = 'manual'))::int`,
      scored: sql<number>`(count(*) filter (where ${jobs.hardFilterPassed} and ${jobs.score} is not null))::int`,
      strong: sql<number>`(count(*) filter (where ${jobs.hardFilterPassed} and ${jobs.verdict} = 'strong'))::int`,
      possible: sql<number>`(count(*) filter (where ${jobs.hardFilterPassed} and ${jobs.verdict} = 'possible'))::int`,
      opened: sql<number>`(count(*) filter (where ${jobs.openedAt} is not null))::int`,
      strongToday: sql<number>`(count(*) filter (where ${jobs.hardFilterPassed} and ${jobs.verdict} = 'strong' and (${jobs.scoredAt} at time zone 'Asia/Baku')::date = (now() at time zone 'Asia/Baku')::date))::int`,
    })
    .from(jobs)
    .where(or(isNull(jobs.postedAt), sql`${jobs.postedAt} >= now() - make_interval(days => ${maxAgeDays})`));
  return row ?? { normalized: 0, passed: 0, filteredOut: 0, flexible: 0, manual: 0, scored: 0, strong: 0, possible: 0, opened: 0, strongToday: 0 };
}

export async function getJobSummary(db: Db, jobId: number) {
  const [row] = await db
    .select({
      id: jobs.id,
      title: jobs.title,
      company: jobs.company,
      hardFilterPassed: jobs.hardFilterPassed,
      hardFilterReasons: jobs.hardFilterReasons,
      filterWarnings: jobs.filterWarnings,
      hoursFit: jobs.hoursFit,
    })
    .from(jobs)
    .where(eq(jobs.id, jobId));
  return row ?? null;
}

// ---------------------------------------------------------------------------
// /jobs/[id]
// ---------------------------------------------------------------------------

export async function getJobDetail(db: Db, jobId: number) {
  const [row] = await db
    .select({
      id: jobs.id,
      source: jobs.source,
      url: jobs.url,
      postedAt: jobs.postedAt,
      ageDays: sql<number | null>`floor(extract(epoch from now() - ${jobs.postedAt}) / 86400)::int`,
      normalized: jobs.normalized,
      description: jobs.description,
      normalizeModel: jobs.normalizeModel,
      normalizePromptVersion: jobs.normalizePromptVersion,
      normalizeWarnings: jobs.normalizeWarnings,
      hardFilterPassed: jobs.hardFilterPassed,
      hardFilterReasons: jobs.hardFilterReasons,
      filterWarnings: jobs.filterWarnings,
      hoursFit: jobs.hoursFit,
      salaryUsdHourlyMin: jobs.salaryUsdHourlyMin,
      salaryUsdHourlyMax: jobs.salaryUsdHourlyMax,
      similarityMax: jobs.similarityMax,
      similarityMean: jobs.similarityMean,
      hasEmbedding: sql<boolean>`${jobs.embedding} is not null`,
      scoreStale: sql<boolean>`coalesce(${jobs.scoredAt} < ${jobs.normalizedAt}, false)`,
      openedAt: jobs.openedAt,
      mentionsCoverLetter,
    })
    .from(jobs)
    .where(eq(jobs.id, jobId));
  return row ?? null;
}
export type JobDetail = NonNullable<Awaited<ReturnType<typeof getJobDetail>>>;

export interface StoredScore {
  id: number;
  model: string;
  promptVersion: string;
  score: number;
  verdict: Verdict;
  dimensionScores: DimensionScores;
  reasons: ScoreReason[];
  dealbreakers: string[];
  gaps: string[];
  questionsToAsk: string[];
  costUsd: number | null;
  createdAt: Date;
}

/** Every score of a job, newest first. */
export async function getJobScores(db: Db, jobId: number): Promise<StoredScore[]> {
  const rows = await db
    .select({
      id: scores.id,
      model: scores.model,
      promptVersion: scores.promptVersion,
      score: scores.score,
      verdict: scores.verdict,
      dimensionScores: scores.dimensionScores,
      reasons: scores.reasons,
      dealbreakers: scores.dealbreakers,
      gaps: scores.gaps,
      questionsToAsk: scores.questionsToAsk,
      costUsd: llmCalls.costUsd,
      createdAt: scores.createdAt,
    })
    .from(scores)
    .leftJoin(llmCalls, eq(llmCalls.id, scores.llmCallId))
    .where(eq(scores.jobId, jobId))
    .orderBy(desc(scores.createdAt), desc(scores.id));
  return rows.map((row) => ({
    ...row,
    dimensionScores: row.dimensionScores as DimensionScores,
    reasons: row.reasons as ScoreReason[],
  }));
}

// ---------------------------------------------------------------------------
// Opened postings
// ---------------------------------------------------------------------------

/** Record the first time the posting link was opened, and return the URL to send the browser to. */
export async function markJobOpened(db: Db, jobId: number): Promise<string | null> {
  const [row] = await db
    .update(jobs)
    .set({ openedAt: sql`coalesce(${jobs.openedAt}, now())` })
    .where(and(eq(jobs.id, jobId), sql`${jobs.url} ~* '^https?://'`))
    .returning({ url: jobs.url });
  return row?.url ?? null;
}
