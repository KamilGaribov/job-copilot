"use server";

import { refresh } from "next/cache";
import { MAX_POSTING_AGE_DAYS } from "@config/filters";
import { getDb } from "@/db/client";
import { clearJobOpened } from "@/db/queries/jobs";
import { getEmbedder } from "@/embeddings";
import { getLlm } from "@/llm";
import { llmErrorMessage } from "@/llm/user-message";
import { embedAndRank } from "@/pipeline/prefilter";
import { loadScoringContext, NoProfileError, scoreAndSave } from "@/pipeline/score-run";

// Single-user local app without auth (see README). A Server Action is still a public
// POST endpoint, so the job id is validated before anything runs.

export type ScoreState =
  | { status: "idle" }
  | { status: "error"; message: string }
  | { status: "success"; message: string };

function jobIdFrom(formData: FormData): number | null {
  const id = Number(formData.get("jobId"));
  return Number.isInteger(id) && id > 0 ? id : null;
}

/** Score one job now (the "Score this job" button on /jobs/[id]). */
export async function scoreJobAction(_prev: ScoreState, formData: FormData): Promise<ScoreState> {
  const jobId = jobIdFrom(formData);
  if (jobId === null) return { status: "error", message: "Unknown job." };
  const db = getDb();

  try {
    // The closest CV items need the job's vector; without one the job is scored without that hint.
    await embedAndRank({ db, getEmbedder }, { maxAgeDays: MAX_POSTING_AGE_DAYS, jobIds: [jobId] }).catch(() => null);
    const context = await loadScoringContext(db);
    const result = await scoreAndSave(jobId, { db, llm: getLlm() }, context, { runTag: `ui:score:${jobId}` });
    refresh();
    return { status: "success", message: `Scored ${result.score}/100 (${result.verdict}) for $${result.costUsd.toFixed(4)}.` };
  } catch (error) {
    if (error instanceof NoProfileError) return { status: "error", message: error.message };
    const message = llmErrorMessage(error, "this job");
    if (!message) console.error("[score] unexpected error:", error instanceof Error ? `${error.name}: ${error.message}` : error);
    return { status: "error", message: message ?? "Something went wrong. Check the server log." };
  }
}

/** Undo an "opened" mark, e.g. after opening a posting by mistake. */
export async function clearOpenedAction(formData: FormData): Promise<void> {
  const jobId = jobIdFrom(formData);
  if (jobId === null) return;
  await clearJobOpened(getDb(), jobId);
  refresh();
}
