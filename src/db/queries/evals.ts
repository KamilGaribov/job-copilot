import { and, eq, isNotNull, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { jobs } from "@/db/schema";
import type { LabelCandidate, LabelCard } from "@/evals/label";
import { fresh, prefilterRank } from "./scoring";

/** Jobs the scorer would see: passed the hard filters and fresh. */
export async function loadLabelCandidates(db: Db, maxAgeDays: number): Promise<LabelCandidate[]> {
  return db
    .select({ id: jobs.id, verdict: jobs.verdict })
    .from(jobs)
    .where(and(eq(jobs.hardFilterPassed, true), fresh(maxAgeDays)));
}

export async function loadLabelCard(db: Db, jobId: number): Promise<LabelCard | null> {
  const [row] = await db
    .select({
      id: jobs.id,
      source: jobs.source,
      ageDays: sql<number | null>`floor(extract(epoch from now() - ${jobs.postedAt}) / 86400)::int`,
      normalized: jobs.normalized,
      description: jobs.description,
      hoursFit: jobs.hoursFit,
      salaryUsdHourlyMin: jobs.salaryUsdHourlyMin,
      salaryUsdHourlyMax: jobs.salaryUsdHourlyMax,
    })
    .from(jobs)
    .where(eq(jobs.id, jobId));
  return row ?? null;
}

export interface PrefilterPosition {
  /** 1 = the job closest to the CV among passed, fresh jobs. */
  position: number;
  rank: number;
}

/** Each passed, fresh job's place in the prefilter ranking: the order pnpm score works through. */
export async function loadPrefilterPositions(db: Db, maxAgeDays: number): Promise<Map<number, PrefilterPosition>> {
  const rows = await db
    .select({
      id: jobs.id,
      rank: prefilterRank,
      position: sql<number>`(row_number() over (order by ${prefilterRank} desc, ${jobs.id}))::int`,
    })
    .from(jobs)
    .where(and(eq(jobs.hardFilterPassed, true), fresh(maxAgeDays), isNotNull(jobs.similarityMax)));
  return new Map(rows.map((row) => [row.id, { position: row.position, rank: row.rank }]));
}
