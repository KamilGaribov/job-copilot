/**
 * Rules that decide which jobs are worth an LLM call and a place in the list.
 * Pure configuration: the code that applies it lives in src/pipeline/filters.ts (Milestone 4).
 */

/** Postings older than this are skipped: applications to old postings rarely get answers. */
export const MAX_POSTING_AGE_DAYS = 30;
