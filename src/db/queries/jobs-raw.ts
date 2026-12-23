import { eq, inArray, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { jobsRaw, type JobSource } from "@/db/schema";
import type { IngestPlan, PreparedJob } from "@/pipeline/ingest";

export interface KnownPosting {
  id: number;
  source: JobSource;
  externalId: string;
  canonicalUrl: string | null;
  contentHash: string;
  duplicateOfId: number | null;
}

/** The dedupe keys of every stored posting. */
export async function loadKnownPostings(db: Db): Promise<KnownPosting[]> {
  return db
    .select({
      id: jobsRaw.id,
      source: jobsRaw.source,
      externalId: jobsRaw.externalId,
      canonicalUrl: jobsRaw.canonicalUrl,
      contentHash: jobsRaw.contentHash,
      duplicateOfId: jobsRaw.duplicateOfId,
    })
    .from(jobsRaw)
    .orderBy(jobsRaw.id);
}

function toRow(job: PreparedJob) {
  return {
    source: job.source,
    externalId: job.externalId,
    url: job.url,
    canonicalUrl: job.canonicalUrl,
    contentHash: job.contentHash,
    title: job.title,
    company: job.company,
    location: job.location,
    description: job.description,
    sourceFields: job.sourceFields,
    postedAt: job.postedAt,
    payload: job.payload,
  };
}

/** Insert one posting (the paste form). Returns its id. */
export async function insertRawPosting(db: Db, job: PreparedJob): Promise<number> {
  const [row] = await db.insert(jobsRaw).values(toRow(job)).returning({ id: jobsRaw.id });
  if (!row) throw new Error("Inserting the posting returned no row");
  return row.id;
}

/** Rows per INSERT: about 13 parameters each, far below Postgres' 65,535 limit. */
const INSERT_CHUNK = 500;

export async function applyIngestPlan(db: Db, plan: IngestPlan): Promise<void> {
  await db.transaction(async (tx) => {
    const touched = plan.actions.flatMap((action) => (action.kind === "touch" ? [action.id] : []));
    for (let i = 0; i < touched.length; i += 5_000) {
      await tx
        .update(jobsRaw)
        .set({ lastSeenAt: sql`now()` })
        .where(inArray(jobsRaw.id, touched.slice(i, i + 5_000)));
    }

    for (const action of plan.actions) {
      if (action.kind !== "update") continue;
      await tx
        .update(jobsRaw)
        .set({ ...toRow(action.job), lastSeenAt: sql`now()`, contentUpdatedAt: sql`now()` })
        .where(eq(jobsRaw.id, action.id));
    }

    // Originals first, so duplicates found within this run can point at their new ids.
    const insertedIds = new Map<number, number>();
    const insertBatch = async (entries: { action: number; row: ReturnType<typeof toRow> & { duplicateOfId: number | null } }[]) => {
      for (let i = 0; i < entries.length; i += INSERT_CHUNK) {
        const chunk = entries.slice(i, i + INSERT_CHUNK);
        const rows = await tx
          .insert(jobsRaw)
          .values(chunk.map((entry) => entry.row))
          .returning({ id: jobsRaw.id, source: jobsRaw.source, externalId: jobsRaw.externalId });
        // Match returned ids by key rather than by position.
        const idByKey = new Map(rows.map((row) => [`${row.source}:${row.externalId}`, row.id]));
        for (const entry of chunk) {
          const id = idByKey.get(`${entry.row.source}:${entry.row.externalId}`);
          if (id !== undefined) insertedIds.set(entry.action, id);
        }
      }
    };

    const firstPass: Parameters<typeof insertBatch>[0] = [];
    const secondPass: Parameters<typeof insertBatch>[0] = [];
    plan.actions.forEach((action, index) => {
      if (action.kind !== "insert") return;
      const ref = action.duplicateOf;
      if (ref?.kind === "planned") {
        secondPass.push({ action: index, row: { ...toRow(action.job), duplicateOfId: null } });
      } else {
        firstPass.push({ action: index, row: { ...toRow(action.job), duplicateOfId: ref?.id ?? null } });
      }
    });

    await insertBatch(firstPass);
    for (const entry of secondPass) {
      const action = plan.actions[entry.action];
      if (action?.kind === "insert" && action.duplicateOf?.kind === "planned") {
        entry.row.duplicateOfId = insertedIds.get(action.duplicateOf.action) ?? null;
      }
    }
    await insertBatch(secondPass);
  });
}

export interface SourceSummary {
  source: JobSource;
  postings: number;
  duplicates: number;
  /** Seconds since an ingest run last saw a posting from this source. */
  secondsSinceSeen: number;
}

/** Per-source counts for the dashboard. The age is computed by the database clock. */
export async function getSourceSummary(db: Db): Promise<SourceSummary[]> {
  return db
    .select({
      source: jobsRaw.source,
      postings: sql<number>`count(*)::int`,
      duplicates: sql<number>`(count(*) filter (where ${jobsRaw.duplicateOfId} is not null))::int`,
      secondsSinceSeen: sql<number>`extract(epoch from now() - max(${jobsRaw.lastSeenAt}))::int`,
    })
    .from(jobsRaw)
    .groupBy(jobsRaw.source)
    .orderBy(jobsRaw.source);
}
