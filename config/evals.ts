/**
 * Evals (Milestone 7): where the datasets and results live, and how the labeling sample
 * is drawn.
 */

export const EVAL_PATHS = {
  /** One JSON line per labeled job (pnpm eval:label). */
  scoreDataset: "evals/score/dataset.jsonl",
  /** One JSON file per hand-checked posting with its expected fields (pnpm eval:extract). */
  extractCases: "evals/extract/cases",
  /** One JSON file per eval run, named by time and kind, so runs can be compared. */
  results: "evals/results",
} as const;

export const SCORE_LABELING = {
  /** Spec 7.7: label 30 real jobs. */
  target: 30,
  /**
   * The sample is stratified by the scorer's current verdict, so every class is in the set
   * even though most jobs are weak. The rest (at least 8) are passed jobs that were never
   * scored because they ranked below the prefilter cut: they show whether the prefilter
   * drops jobs the candidate would want (recall).
   */
  quotas: { strong: 6, possible: 8, weak: 8 },
  /** Characters of the description shown before "m" shows all of it. */
  previewChars: 1_800,
} as const;

/** A must-have skills list counts as correct when its F1 against the expected list reaches this. */
export const SKILLS_F1_PASS = 0.75;
