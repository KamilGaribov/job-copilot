import type { Db } from "@/db/client";
import { llmCalls } from "@/db/schema";

export type LlmPurpose = (typeof llmCalls.$inferInsert)["purpose"];

/** One row of llm_calls. Metadata only: never prompt or output text. */
export interface LlmCallRecord {
  purpose: LlmPurpose;
  provider: string;
  model: string;
  requestedModel: string | null;
  promptVersion: string | null;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  costUsd: number;
  latencyMs: number;
  success: boolean;
  stopReason: string | null;
  error: string | null;
  runTag: string | null;
  jobId: number | null;
}

export interface CallLogger {
  /** Returns the new row id. */
  record(entry: LlmCallRecord): Promise<number>;
}

export function createDbCallLogger(db: Db): CallLogger {
  return {
    async record(entry) {
      const [row] = await db.insert(llmCalls).values(entry).returning({ id: llmCalls.id });
      if (!row) throw new Error("llm_calls insert returned no row");
      return row.id;
    },
  };
}

/**
 * Observability must not break the feature: if the insert fails we still return
 * the model's answer, and report the logging failure on stderr.
 */
export async function recordSafely(logger: CallLogger, entry: LlmCallRecord): Promise<number | null> {
  try {
    return await logger.record(entry);
  } catch (error) {
    console.error(
      `[llm_calls] failed to record ${entry.purpose} call:`,
      error instanceof Error ? error.message : error,
    );
    return null;
  }
}

/** In-memory logger for tests and live checks that should not touch the database. */
export function createMemoryCallLogger(): CallLogger & { entries: LlmCallRecord[] } {
  const entries: LlmCallRecord[] = [];
  return {
    entries,
    async record(entry) {
      entries.push(entry);
      return entries.length;
    },
  };
}
