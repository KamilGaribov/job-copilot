import { and, desc, eq, inArray, isNotNull, isNull, lt, or, sql, type SQL } from "drizzle-orm";
import { PREFILTER } from "@config/scoring";
import type { Db } from "@/db/client";
import { jobs, profileItems, scores } from "@/db/schema";
import type { DimensionScores, ScoreReason, Verdict } from "@/pipeline/score";
import type { HoursFit, NormalizedJob } from "@/schemas/job";
import { PROFILE_ID } from "./profile";

/*
 * Prefilter and scoring queries. Similarity is computed by Postgres with pgvector:
 * `<=>` is cosine distance, so 1 - distance is cosine similarity (1 = same direction).
 */

/** Posted within maxAgeDays, or with no posting date (unknown dates pass, like every unknown). */
export const fresh = (maxAgeDays: number) =>
  or(isNull(jobs.postedAt), sql`${jobs.postedAt} >= now() - make_interval(days => ${maxAgeDays})`) as SQL;

/** The prefilter rank from config: a weighted mix of the best and the mean CV item similarity. */
export const prefilterRank = sql<number>`(${PREFILTER.weights.max}::real * ${jobs.similarityMax} + ${PREFILTER.weights.mean}::real * ${jobs.similarityMean})`;

// ---------------------------------------------------------------------------
// Embeddings and similarity
// ---------------------------------------------------------------------------

export interface JobToEmbed {
  id: number;
  normalized: NormalizedJob;
}

/** Jobs that passed the hard filters and have no vector yet (new, or normalized again), or the named jobs. */
export async function loadJobsToEmbed(db: Db, maxAgeDays: number, jobIds?: readonly number[]): Promise<JobToEmbed[]> {
  // Named jobs (scoring one job from its page) are embedded whatever their filter result.
  const conditions = jobIds
    ? [isNull(jobs.embedding), inArray(jobs.id, [...jobIds])]
    : [eq(jobs.hardFilterPassed, true), isNull(jobs.embedding), fresh(maxAgeDays)];
  return db.select({ id: jobs.id, normalized: jobs.normalized }).from(jobs).where(and(...conditions));
}

export async function saveJobEmbeddings(db: Db, rows: readonly { id: number; embedding: number[] }[]): Promise<void> {
  if (rows.length === 0) return;
  await db.transaction(async (tx) => {
    for (const row of rows) await tx.update(jobs).set({ embedding: row.embedding }).where(eq(jobs.id, row.id));
  });
}

/**
 * Recompute similarity_max and similarity_mean for every job with a vector, against every
 * CV item with a vector. A few hundred jobs × a few dozen items is a quick query, so it runs
 * in full each time and never goes stale when the CV changes.
 */
export async function refreshSimilarities(db: Db): Promise<number> {
  const result = await db.execute(sql`
    update ${jobs} set similarity_max = s.best, similarity_mean = s.mean
    from (
      select j.id, max(1 - (j.embedding <=> p.embedding)) as best, avg(1 - (j.embedding <=> p.embedding)) as mean
      from ${jobs} j
      join ${profileItems} p on p.profile_id = ${PROFILE_ID} and p.embedding is not null
      where j.embedding is not null
      group by j.id
    ) s
    where ${jobs.id} = s.id`);
  return result.rowCount ?? 0;
}

export interface ClosestItem {
  id: number;
  text: string;
  context: string | null;
  similarity: number;
}

/** The CV items nearest to a job's vector (uses the HNSW index on profile_items). */
export async function closestProfileItems(db: Db, jobId: number, limit: number): Promise<ClosestItem[]> {
  const target = sql`(select ${jobs.embedding} from ${jobs} where ${jobs.id} = ${jobId})`;
  return db
    .select({
      id: profileItems.id,
      text: profileItems.text,
      context: profileItems.context,
      similarity: sql<number>`1 - (${profileItems.embedding} <=> ${target})`.mapWith(Number),
    })
    .from(profileItems)
    .where(and(eq(profileItems.profileId, PROFILE_ID), isNotNull(profileItems.embedding), sql`${target} is not null`))
    .orderBy(sql`${profileItems.embedding} <=> ${target}`)
    .limit(limit);
}

// ---------------------------------------------------------------------------
// Choosing and loading jobs to score
// ---------------------------------------------------------------------------

export interface ScoreCandidate {
  id: number;
  title: string;
  company: string | null;
  similarityMax: number;
  rank: number;
  scoredAt: Date | null;
  /** For the cost estimate. */
  descriptionChars: number;
}

/**
 * Passed jobs with a similarity, best prefilter rank first. Without `rescore`, only jobs
 * never scored or normalized again since their last score.
 */
export async function loadScoreCandidates(
  db: Db,
  options: { maxAgeDays: number; rescore: boolean; jobIds?: readonly number[] },
): Promise<ScoreCandidate[]> {
  const conditions = [eq(jobs.hardFilterPassed, true), isNotNull(jobs.similarityMax), fresh(options.maxAgeDays)];
  if (!options.rescore) conditions.push(or(isNull(jobs.scoredAt), lt(jobs.scoredAt, jobs.normalizedAt)) as SQL);
  if (options.jobIds) conditions.push(inArray(jobs.id, [...options.jobIds]));
  return db
    .select({
      id: jobs.id,
      title: jobs.title,
      company: jobs.company,
      similarityMax: sql<number>`${jobs.similarityMax}`.mapWith(Number),
      rank: prefilterRank.mapWith(Number),
      scoredAt: jobs.scoredAt,
      descriptionChars: sql<number>`length(${jobs.description})`.mapWith(Number),
    })
    .from(jobs)
    .where(and(...conditions))
    .orderBy(desc(prefilterRank), desc(jobs.id));
}

export interface JobForScoring {
  id: number;
  normalized: NormalizedJob;
  description: string;
  hoursFit: HoursFit | null;
  salaryUsdHourlyMax: number | null;
  salaryUsdHourlyMin: number | null;
}

export async function loadJobForScoring(db: Db, jobId: number): Promise<JobForScoring | null> {
  const [row] = await db
    .select({
      id: jobs.id,
      normalized: jobs.normalized,
      description: jobs.description,
      hoursFit: jobs.hoursFit,
      salaryUsdHourlyMax: jobs.salaryUsdHourlyMax,
      salaryUsdHourlyMin: jobs.salaryUsdHourlyMin,
    })
    .from(jobs)
    .where(eq(jobs.id, jobId));
  return row ?? null;
}

// ---------------------------------------------------------------------------
// Saving scores
// ---------------------------------------------------------------------------

export interface NewScore {
  jobId: number;
  model: string;
  promptVersion: string;
  score: number;
  verdict: Verdict;
  dimensionScores: DimensionScores;
  reasons: ScoreReason[];
  dealbreakers: string[];
  gaps: string[];
  questionsToAsk: string[];
  llmCallId: number | null;
}

/** Insert the score (history is kept) and copy it onto the job for listing. */
export async function saveScore(db: Db, row: NewScore): Promise<number> {
  return db.transaction(async (tx) => {
    const [saved] = await tx.insert(scores).values(row).returning({ id: scores.id, createdAt: scores.createdAt });
    if (!saved) throw new Error(`Saving the score for job ${row.jobId} returned no row`);
    await tx
      .update(jobs)
      .set({
        score: row.score,
        verdict: row.verdict,
        scoredAt: saved.createdAt,
        status: sql`case when ${jobs.hardFilterPassed} then 'scored'::job_status else ${jobs.status} end`,
      })
      .where(eq(jobs.id, row.jobId));
    return saved.id;
  });
}

export interface LatestScoreForRecompute {
  scoreId: number;
  jobId: number;
  dimensionScores: DimensionScores;
  dealbreakers: string[];
  reasons: ScoreReason[];
  normalized: NormalizedJob;
  hoursFit: HoursFit | null;
  salaryUsdHourlyMax: number | null;
  salaryUsdHourlyMin: number | null;
}

/** Each job's latest score with the facts the code-scored dimensions need. */
export async function loadLatestScores(db: Db): Promise<LatestScoreForRecompute[]> {
  const rows = await db
    .selectDistinctOn([scores.jobId], {
      scoreId: scores.id,
      jobId: scores.jobId,
      dimensionScores: scores.dimensionScores,
      dealbreakers: scores.dealbreakers,
      reasons: scores.reasons,
      normalized: jobs.normalized,
      hoursFit: jobs.hoursFit,
      salaryUsdHourlyMax: jobs.salaryUsdHourlyMax,
      salaryUsdHourlyMin: jobs.salaryUsdHourlyMin,
    })
    .from(scores)
    .innerJoin(jobs, eq(jobs.id, scores.jobId))
    .orderBy(scores.jobId, desc(scores.createdAt), desc(scores.id));
  return rows.map((row) => ({
    ...row,
    dimensionScores: row.dimensionScores as DimensionScores,
    reasons: row.reasons as ScoreReason[],
  }));
}

/** Overwrite points, total and verdict of a stored score (after a config change), and the job's copy. */
export async function updateComputedScores(
  db: Db,
  updates: readonly { scoreId: number; jobId: number; score: number; verdict: Verdict; dimensionScores: DimensionScores; reasons: ScoreReason[] }[],
): Promise<void> {
  if (updates.length === 0) return;
  await db.transaction(async (tx) => {
    for (const update of updates) {
      await tx
        .update(scores)
        .set({ score: update.score, verdict: update.verdict, dimensionScores: update.dimensionScores, reasons: update.reasons })
        .where(eq(scores.id, update.scoreId));
      await tx.update(jobs).set({ score: update.score, verdict: update.verdict }).where(eq(jobs.id, update.jobId));
    }
  });
}
