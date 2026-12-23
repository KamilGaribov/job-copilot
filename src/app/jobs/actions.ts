"use server";

import { refresh } from "next/cache";
import { MAX_POSTING_AGE_DAYS } from "@config/filters";
import { getDb } from "@/db/client";
import { isApplicationStatus, pushFollowUp, saveNotes, setApplicationStatus, setFollowUp, undoOpened } from "@/db/queries/applications";
import { getEmbedder } from "@/embeddings";
import { getLlm } from "@/llm";
import { llmErrorMessage } from "@/llm/user-message";
import { loadLetterContext, writeAndSaveLetter } from "@/pipeline/cover-letter-run";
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

export type LetterState = ScoreState;

/** Write a cover letter for one job (the "Write cover letter" button on /jobs/[id]). */
export async function generateLetterAction(_prev: LetterState, formData: FormData): Promise<LetterState> {
  const jobId = jobIdFrom(formData);
  if (jobId === null) return { status: "error", message: "Unknown job." };
  const db = getDb();

  try {
    const context = await loadLetterContext(db);
    const letter = await writeAndSaveLetter(jobId, { db, llm: getLlm() }, context, { runTag: `ui:letter:${jobId}` });
    refresh();
    const checks = letter.verified ? "passed every check" : `has ${letter.problems.length} warning(s)`;
    return { status: "success", message: `Written in ${letter.attempts} attempt(s), ${checks}, for $${letter.costUsd.toFixed(4)}.` };
  } catch (error) {
    if (error instanceof NoProfileError) return { status: "error", message: error.message };
    const message = llmErrorMessage(error, "this job");
    if (!message) console.error("[letter] unexpected error:", error instanceof Error ? `${error.name}: ${error.message}` : error);
    return { status: "error", message: message ?? "Something went wrong. Check the server log." };
  }
}

/** Shortlist, mark applied, or move an application to any status. */
export async function setStatusAction(formData: FormData): Promise<void> {
  const jobId = jobIdFrom(formData);
  const status = formData.get("status");
  if (jobId === null || !isApplicationStatus(status)) return;
  await setApplicationStatus(getDb(), jobId, status);
  refresh();
}

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function isCalendarDate(value: string): boolean {
  if (!DATE_PATTERN.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

/** Set the follow-up date; an empty date clears it. */
export async function saveFollowUpAction(formData: FormData): Promise<void> {
  const jobId = jobIdFrom(formData);
  const raw = String(formData.get("followUpAt") ?? "").trim();
  if (jobId === null || (raw !== "" && !isCalendarDate(raw))) return;
  await setFollowUp(getDb(), jobId, raw === "" ? null : raw);
  refresh();
}

/** "Followed up": the next reminder moves a week ahead (config/applications.ts). */
export async function followedUpAction(formData: FormData): Promise<void> {
  const jobId = jobIdFrom(formData);
  if (jobId === null) return;
  await pushFollowUp(getDb(), jobId);
  refresh();
}

export type NotesState = { status: "idle" } | { status: "saved" } | { status: "error"; message: string };

const MAX_NOTES_CHARS = 5_000;

export async function saveNotesAction(_prev: NotesState, formData: FormData): Promise<NotesState> {
  const jobId = jobIdFrom(formData);
  if (jobId === null) return { status: "error", message: "Unknown job." };
  const notes = String(formData.get("notes") ?? "").trim();
  if (notes.length > MAX_NOTES_CHARS) return { status: "error", message: `Notes are limited to ${MAX_NOTES_CHARS} characters.` };
  await saveNotes(getDb(), jobId, notes === "" ? null : notes);
  refresh();
  return { status: "saved" };
}

/**
 * Undo an "opened" mark, e.g. after opening a posting by mistake. Opening meant applying,
 * so the application goes back to shortlisted (or away, if it held nothing else).
 */
export async function clearOpenedAction(formData: FormData): Promise<void> {
  const jobId = jobIdFrom(formData);
  if (jobId === null) return;
  await undoOpened(getDb(), jobId);
  refresh();
}
