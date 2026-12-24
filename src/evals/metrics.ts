import { VERDICTS, type Verdict } from "@/pipeline/score";

/*
 * Metrics for the scoring eval: how the scorer's verdicts and scores compare with the
 * candidate's own labels. Pure functions, so the numbers in a results file can be
 * recomputed and tested.
 */

export interface LabeledPrediction {
  label: Verdict;
  predicted: Verdict;
}

/** strong > possible > weak, as numbers for rank correlation. */
export const VERDICT_ORDER: Record<Verdict, number> = { weak: 0, possible: 1, strong: 2 };

export type ConfusionMatrix = Record<Verdict, Record<Verdict, number>>;

/** Rows are the candidate's labels, columns the scorer's verdicts. */
export function confusionMatrix(pairs: readonly LabeledPrediction[]): ConfusionMatrix {
  const matrix = Object.fromEntries(VERDICTS.map((label) => [label, Object.fromEntries(VERDICTS.map((p) => [p, 0]))])) as ConfusionMatrix;
  for (const { label, predicted } of pairs) matrix[label][predicted] += 1;
  return matrix;
}

export function accuracy(pairs: readonly LabeledPrediction[]): number | null {
  if (pairs.length === 0) return null;
  return pairs.filter((pair) => pair.label === pair.predicted).length / pairs.length;
}

/** strong labeled weak, or weak labeled strong: the mistakes that cost the most. */
export function offByTwo(pairs: readonly LabeledPrediction[]): number {
  return pairs.filter((pair) => Math.abs(VERDICT_ORDER[pair.label] - VERDICT_ORDER[pair.predicted]) === 2).length;
}

export interface ClassMetrics {
  /** Of the jobs the scorer called this class, the share the candidate agreed with. */
  precision: number | null;
  /** Of the jobs the candidate put in this class, the share the scorer found. */
  recall: number | null;
  support: number;
}

export function perClass(pairs: readonly LabeledPrediction[]): Record<Verdict, ClassMetrics> {
  const result = {} as Record<Verdict, ClassMetrics>;
  for (const verdict of VERDICTS) {
    const predicted = pairs.filter((pair) => pair.predicted === verdict);
    const actual = pairs.filter((pair) => pair.label === verdict);
    const hits = pairs.filter((pair) => pair.predicted === verdict && pair.label === verdict).length;
    result[verdict] = {
      precision: predicted.length > 0 ? hits / predicted.length : null,
      recall: actual.length > 0 ? hits / actual.length : null,
      support: actual.length,
    };
  }
  return result;
}

/** Ranks from 1, with ties given the average of the ranks they span. */
export function averageRanks(values: readonly number[]): number[] {
  const order = values.map((value, index) => ({ value, index })).sort((a, b) => a.value - b.value);
  const ranks = new Array<number>(values.length);
  let start = 0;
  while (start < order.length) {
    let end = start;
    while (end + 1 < order.length && order[end + 1]!.value === order[start]!.value) end += 1;
    const rank = (start + end) / 2 + 1;
    for (let i = start; i <= end; i += 1) ranks[order[i]!.index] = rank;
    start = end + 1;
  }
  return ranks;
}

export function pearson(xs: readonly number[], ys: readonly number[]): number | null {
  if (xs.length !== ys.length || xs.length < 2) return null;
  const mean = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
  const mx = mean(xs);
  const my = mean(ys);
  let cov = 0;
  let vx = 0;
  let vy = 0;
  for (let i = 0; i < xs.length; i += 1) {
    const dx = xs[i]! - mx;
    const dy = ys[i]! - my;
    cov += dx * dy;
    vx += dx * dx;
    vy += dy * dy;
  }
  // No spread in one of them (every label the same): correlation is undefined, not zero.
  if (vx === 0 || vy === 0) return null;
  return cov / Math.sqrt(vx * vy);
}

/**
 * Spearman rank correlation: Pearson on the ranks. It asks "does a higher score go with a
 * better label?" without assuming the score is linear, and it uses the 0–100 score, so it
 * rewards a scorer whose numbers order jobs well even where the verdict cut is off.
 */
export function spearman(xs: readonly number[], ys: readonly number[]): number | null {
  return pearson(averageRanks(xs), averageRanks(ys));
}

export interface Thresholds {
  strong: number;
  possible: number;
}

export function verdictWith(score: number, thresholds: Thresholds): Verdict {
  return score >= thresholds.strong ? "strong" : score >= thresholds.possible ? "possible" : "weak";
}

export interface ThresholdSweep {
  current: Thresholds & { accuracy: number | null };
  best: Thresholds & { accuracy: number | null };
}

/**
 * Which verdict cut-offs would have matched the labels best. Scores are stored, so this
 * costs nothing. In-sample on a small set it is a hint, not a fit: a change should hold up
 * on labels added later.
 */
export function thresholdSweep(rows: readonly { score: number; label: Verdict }[], current: Thresholds, step = 5): ThresholdSweep {
  const accuracyWith = (thresholds: Thresholds) =>
    accuracy(rows.map((row) => ({ label: row.label, predicted: verdictWith(row.score, thresholds) })));
  let best: Thresholds & { accuracy: number | null } = { ...current, accuracy: accuracyWith(current) };
  const distance = (t: Thresholds) => Math.abs(t.strong - current.strong) + Math.abs(t.possible - current.possible);
  for (let strong = 40; strong <= 95; strong += step) {
    for (let possible = 20; possible < strong; possible += step) {
      const candidate = { strong, possible };
      const value = accuracyWith(candidate);
      if (value === null || best.accuracy === null) continue;
      // Ties go to the cut-offs closest to the current ones: the smallest change that helps.
      if (value > best.accuracy || (value === best.accuracy && distance(candidate) < distance(best))) best = { ...candidate, accuracy: value };
    }
  }
  return { current: { ...current, accuracy: accuracyWith(current) }, best };
}

export interface PrefilterRecall {
  topN: number;
  /** Labeled strong or possible by the candidate. */
  positives: number;
  /** Of those, how many the prefilter ranks inside its top N (the jobs that get scored). */
  inTopN: number;
  recall: number | null;
}

/**
 * Recall of the first stage: of the jobs the candidate wants, how many the embedding
 * prefilter would send to the scorer. The sample is stratified, so this is a check for
 * misses, not an unbiased estimate.
 */
export function prefilterRecall(rows: readonly { label: Verdict; position: number | null }[], topN: number): PrefilterRecall {
  const positives = rows.filter((row) => row.label !== "weak");
  const inTopN = positives.filter((row) => row.position !== null && row.position <= topN).length;
  return { topN, positives: positives.length, inTopN, recall: positives.length > 0 ? inTopN / positives.length : null };
}
