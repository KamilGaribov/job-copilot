import { sql } from "drizzle-orm";
import { getDb, schema } from "@/db/client";

export type SystemStatus =
  | {
      ok: true;
      pgvectorVersion: string | null;
      counts: Record<"profileItems" | "jobsRaw" | "jobs" | "scores" | "applications" | "llmCalls", number>;
    }
  | { ok: false; error: string };

/** Health check for the dashboard: proves the DB, migrations and pgvector are in place. */
export async function getSystemStatus(): Promise<SystemStatus> {
  try {
    const db = getDb();
    const ext = await db.execute<{ extversion: string }>(
      sql`select extversion from pg_extension where extname = 'vector'`,
    );
    const [profileItems, jobsRaw, jobs, scores, applications, llmCalls] = await Promise.all([
      db.$count(schema.profileItems),
      db.$count(schema.jobsRaw),
      db.$count(schema.jobs),
      db.$count(schema.scores),
      db.$count(schema.applications),
      db.$count(schema.llmCalls),
    ]);
    return {
      ok: true,
      pgvectorVersion: ext.rows[0]?.extversion ?? null,
      counts: { profileItems, jobsRaw, jobs, scores, applications, llmCalls },
    };
  } catch (error) {
    // Only the message: driver errors can carry connection details in other fields.
    return { ok: false, error: error instanceof Error ? error.message : "Unknown database error" };
  }
}
