import { count, desc, isNotNull, like, sql } from "drizzle-orm";
import { CANDIDATE } from "@config/filters";
import type { Db } from "@/db/client";
import { jobs, llmCalls, profileItems } from "@/db/schema";

/*
 * Spend from llm_calls, the log every LLM and embedding call writes (Milestone 1).
 * Days are Baku calendar days and the week starts on Monday in Baku, computed by the
 * database, like the follow-up dates.
 */

const bakuDay = sql`(${llmCalls.createdAt} at time zone ${CANDIDATE.timeZone})::date`;
const today = sql`(now() at time zone ${CANDIDATE.timeZone})::date`;
const weekStart = sql`date_trunc('week', now() at time zone ${CANDIDATE.timeZone})::date`;
const usd = sql<number>`coalesce(sum(${llmCalls.costUsd}), 0)::float8`;
const isEval = like(llmCalls.runTag, "eval:%");

export interface CostTotals {
  allTimeUsd: number;
  weekUsd: number;
  todayUsd: number;
  evalUsd: number;
  calls: number;
  failedCalls: number;
}

export async function getCostTotals(db: Db): Promise<CostTotals> {
  const [row] = await db
    .select({
      allTimeUsd: usd,
      weekUsd: sql<number>`coalesce(sum(${llmCalls.costUsd}) filter (where ${bakuDay} >= ${weekStart}), 0)::float8`,
      todayUsd: sql<number>`coalesce(sum(${llmCalls.costUsd}) filter (where ${bakuDay} = ${today}), 0)::float8`,
      evalUsd: sql<number>`coalesce(sum(${llmCalls.costUsd}) filter (where ${isEval}), 0)::float8`,
      calls: sql<number>`count(*)::int`,
      failedCalls: sql<number>`(count(*) filter (where not ${llmCalls.success}))::int`,
    })
    .from(llmCalls);
  return row ?? { allTimeUsd: 0, weekUsd: 0, todayUsd: 0, evalUsd: 0, calls: 0, failedCalls: 0 };
}

export interface DailySpend {
  /** YYYY-MM-DD in Baku. */
  day: string;
  usd: number;
  calls: number;
}

/** One row per day for the last `days` days, today included; days without calls are zero. */
export async function getDailySpend(db: Db, days = 30): Promise<DailySpend[]> {
  const result = await db.execute<{ day: string; usd: number; calls: number }>(sql`
    with spend as (
      select ${bakuDay} as day, sum(${llmCalls.costUsd})::float8 as usd, count(*)::int as calls
      from ${llmCalls}
      where ${llmCalls.createdAt} >= now() - make_interval(days => ${days + 1})
      group by 1
    )
    select to_char(d::date, 'YYYY-MM-DD') as day, coalesce(spend.usd, 0)::float8 as usd, coalesce(spend.calls, 0)::int as calls
    from generate_series(${today} - ${days - 1}::int, ${today}, interval '1 day') as d
    left join spend on spend.day = d::date
    order by d
  `);
  return result.rows.map((row) => ({ day: row.day, usd: Number(row.usd), calls: Number(row.calls) }));
}

export interface PurposeSpend {
  purpose: string;
  calls: number;
  failed: number;
  usd: number;
  avgUsd: number;
  avgLatencyMs: number;
  /** Share of input tokens read from the prompt cache. */
  cacheShare: number | null;
}

export async function getSpendByPurpose(db: Db): Promise<PurposeSpend[]> {
  const rows = await db
    .select({
      purpose: llmCalls.purpose,
      calls: sql<number>`count(*)::int`,
      failed: sql<number>`(count(*) filter (where not ${llmCalls.success}))::int`,
      usd,
      avgUsd: sql<number>`coalesce(avg(${llmCalls.costUsd}) filter (where ${llmCalls.success}), 0)::float8`,
      avgLatencyMs: sql<number>`coalesce(avg(${llmCalls.latencyMs}) filter (where ${llmCalls.success}), 0)::float8`,
      cacheShare: sql<number | null>`(sum(${llmCalls.cacheReadTokens})::float8 / nullif(sum(${llmCalls.inputTokens} + ${llmCalls.cacheReadTokens} + ${llmCalls.cacheWriteTokens}), 0))`,
    })
    .from(llmCalls)
    .groupBy(llmCalls.purpose)
    .orderBy(desc(usd));
  return rows;
}

export interface ModelSpend {
  model: string;
  purpose: string;
  calls: number;
  usd: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
}

export async function getSpendByModel(db: Db): Promise<ModelSpend[]> {
  return db
    .select({
      model: llmCalls.model,
      purpose: llmCalls.purpose,
      calls: sql<number>`count(*)::int`,
      usd,
      inputTokens: sql<number>`coalesce(sum(${llmCalls.inputTokens}), 0)::int`,
      outputTokens: sql<number>`coalesce(sum(${llmCalls.outputTokens}), 0)::int`,
      cacheReadTokens: sql<number>`coalesce(sum(${llmCalls.cacheReadTokens}), 0)::int`,
    })
    .from(llmCalls)
    .groupBy(llmCalls.model, llmCalls.purpose)
    .orderBy(desc(usd));
}

export interface EvalRunSpend {
  runTag: string;
  calls: number;
  usd: number;
  startedAt: Date;
}

export async function getEvalRunSpend(db: Db, limit = 10): Promise<EvalRunSpend[]> {
  const rows = await db
    .select({ runTag: llmCalls.runTag, calls: sql<number>`count(*)::int`, usd, startedAt: sql<Date>`min(${llmCalls.createdAt})` })
    .from(llmCalls)
    .where(isEval)
    .groupBy(llmCalls.runTag)
    .orderBy(desc(sql`min(${llmCalls.createdAt})`))
    .limit(limit);
  return rows.map((row) => ({ ...row, runTag: row.runTag ?? "", startedAt: new Date(row.startedAt) }));
}

export interface UnitCosts {
  /** Average successful call per job. Null until the step has run. */
  normalizeUsd: number | null;
  scoreUsd: number | null;
  letterUsd: number | null;
  /** All embedding spend divided by everything embedded (passed jobs and CV items). */
  embedUsd: number | null;
  /** Share of normalized jobs that pass the hard filters. */
  passRate: number | null;
}

export async function getUnitCosts(db: Db): Promise<UnitCosts> {
  const avgFor = (purpose: "job_normalize" | "job_score" | "cover_letter") =>
    // Eval runs use small or fictional inputs; leave them out of the per-job averages.
    sql<number | null>`(avg(${llmCalls.costUsd}) filter (where ${llmCalls.success} and ${llmCalls.purpose} = ${purpose} and not coalesce(${isEval}, false)))::float8`;
  const [calls] = await db
    .select({
      normalizeUsd: avgFor("job_normalize"),
      scoreUsd: avgFor("job_score"),
      letterUsd: avgFor("cover_letter"),
      embeddingUsd: sql<number>`coalesce(sum(${llmCalls.costUsd}) filter (where ${llmCalls.purpose} = 'embedding'), 0)::float8`,
    })
    .from(llmCalls);
  const [embeddedJobs] = await db.select({ n: count() }).from(jobs).where(isNotNull(jobs.embedding));
  const [embeddedItems] = await db.select({ n: count() }).from(profileItems).where(isNotNull(profileItems.embedding));
  const [funnel] = await db
    .select({ normalized: count(), passed: sql<number>`(count(*) filter (where ${jobs.hardFilterPassed}))::int` })
    .from(jobs)
    .where(isNotNull(jobs.hardFilterPassed));
  const embedded = (embeddedJobs?.n ?? 0) + (embeddedItems?.n ?? 0);
  return {
    normalizeUsd: calls?.normalizeUsd ?? null,
    scoreUsd: calls?.scoreUsd ?? null,
    letterUsd: calls?.letterUsd ?? null,
    embedUsd: embedded > 0 && calls ? calls.embeddingUsd / embedded : null,
    passRate: funnel && funnel.normalized > 0 ? funnel.passed / funnel.normalized : null,
  };
}
