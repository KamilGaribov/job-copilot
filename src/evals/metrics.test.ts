import { describe, expect, it } from "vitest";
import type { Verdict } from "@/pipeline/score";
import {
  accuracy,
  averageRanks,
  confusionMatrix,
  offByTwo,
  pearson,
  perClass,
  prefilterRecall,
  spearman,
  thresholdSweep,
  verdictWith,
  type LabeledPrediction,
} from "./metrics";

const pair = (label: Verdict, predicted: Verdict): LabeledPrediction => ({ label, predicted });

describe("classification metrics", () => {
  const pairs = [pair("strong", "strong"), pair("strong", "possible"), pair("possible", "possible"), pair("weak", "strong"), pair("weak", "weak")];

  it("counts a confusion matrix with labels as rows", () => {
    const matrix = confusionMatrix(pairs);
    expect(matrix.strong).toEqual({ strong: 1, possible: 1, weak: 0 });
    expect(matrix.weak).toEqual({ strong: 1, possible: 0, weak: 1 });
  });

  it("computes accuracy and the costly strong/weak mix-ups", () => {
    expect(accuracy(pairs)).toBeCloseTo(3 / 5);
    expect(accuracy([])).toBeNull();
    expect(offByTwo(pairs)).toBe(1);
  });

  it("computes precision and recall per class", () => {
    const strong = perClass(pairs).strong;
    expect(strong.precision).toBeCloseTo(1 / 2);
    expect(strong.recall).toBeCloseTo(1 / 2);
    expect(strong.support).toBe(2);
    expect(perClass([pair("weak", "weak")]).strong).toEqual({ precision: null, recall: null, support: 0 });
  });
});

describe("rank correlation", () => {
  it("gives tied values their average rank", () => {
    expect(averageRanks([10, 20, 20, 30])).toEqual([1, 2.5, 2.5, 4]);
  });

  it("is 1 for the same order and -1 for the reverse", () => {
    expect(spearman([1, 2, 3, 4], [10, 20, 30, 40])).toBeCloseTo(1);
    expect(spearman([1, 2, 3, 4], [9, 7, 5, 1])).toBeCloseTo(-1);
  });

  it("ignores scale: only the order counts", () => {
    expect(spearman([1, 2, 3, 100], [1, 2, 3, 4])).toBeCloseTo(1);
    expect(pearson([1, 2, 3, 100], [1, 2, 3, 4])).toBeLessThan(1);
  });

  it("handles three-level labels with many ties", () => {
    const scores = [80, 75, 60, 55, 30, 20];
    const labels = [2, 2, 1, 1, 0, 0];
    expect(spearman(scores, labels)).toBeCloseTo(0.956, 2);
  });

  it("is undefined when every label is the same", () => {
    expect(spearman([1, 2, 3], [1, 1, 1])).toBeNull();
    expect(spearman([1], [1])).toBeNull();
  });
});

describe("thresholdSweep", () => {
  it("finds cut-offs that fit the labels better, preferring the smallest change", () => {
    const rows = [
      { score: 66, label: "strong" as const },
      { score: 72, label: "strong" as const },
      { score: 55, label: "possible" as const },
      { score: 40, label: "weak" as const },
    ];
    const sweep = thresholdSweep(rows, { strong: 70, possible: 50 });
    expect(sweep.current.accuracy).toBeCloseTo(3 / 4);
    expect(sweep.best).toEqual({ strong: 65, possible: 50, accuracy: 1 });
  });

  it("keeps the current cut-offs when nothing does better", () => {
    const rows = [{ score: 80, label: "strong" as const }, { score: 30, label: "weak" as const }];
    expect(thresholdSweep(rows, { strong: 70, possible: 50 }).best).toEqual({ strong: 70, possible: 50, accuracy: 1 });
  });

  it("maps a score to a verdict", () => {
    expect(verdictWith(70, { strong: 70, possible: 50 })).toBe("strong");
    expect(verdictWith(49, { strong: 70, possible: 50 })).toBe("weak");
  });
});

describe("prefilterRecall", () => {
  it("counts wanted jobs inside the prefilter's top N", () => {
    const result = prefilterRecall(
      [
        { label: "strong", position: 3 },
        { label: "possible", position: 120 },
        { label: "possible", position: null },
        { label: "weak", position: 1 },
      ],
      40,
    );
    expect(result).toEqual({ topN: 40, positives: 3, inTopN: 1, recall: 1 / 3 });
  });
});
