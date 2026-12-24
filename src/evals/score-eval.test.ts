import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { PREFILTER, VERDICT_THRESHOLDS } from "@config/scoring";
import type { Verdict } from "@/pipeline/score";
import { listResults, resultFileName, writeResult, type ScoreEvalRow } from "./results";
import { buildScoreEvalResult, formatScoreEvalReport } from "./score-eval";

function row(jobId: number, label: Verdict, score: number, verdict: Verdict, position: number | null): ScoreEvalRow {
  return {
    jobId,
    title: `Job ${jobId}`,
    company: null,
    label,
    stratum: "unscored",
    score,
    verdict,
    levels: { skills: "good", scope: "good", ai: "minor" },
    capped: false,
    model: "claude-opus-5-5",
    costUsd: 0.02,
    latencyMs: 7000,
    prefilterPosition: position,
    prefilterRank: position === null ? null : 1 - position / 1000,
    changedSinceLabel: false,
  };
}

const ROWS = [
  row(1, "strong", 75, "strong", 2),
  row(2, "strong", 66, "possible", 90),
  row(3, "possible", 58, "possible", 10),
  row(4, "weak", 35, "weak", 200),
  row(5, "weak", 72, "strong", 5),
];

const result = () =>
  buildScoreEvalResult({ rows: ROWS, errors: [{ jobId: 9, error: "timeout" }], labeled: 6, createdAt: "2026-12-24T10:00:00.000Z", requestedModel: "claude-opus-5-5" });

describe("buildScoreEvalResult", () => {
  it("computes the metrics from the rows", () => {
    const r = result();
    expect(r.evaluated).toBe(5);
    expect(r.labeled).toBe(6);
    expect(r.metrics.accuracy).toBeCloseTo(3 / 5);
    expect(r.metrics.offByTwo).toBe(1);
    expect(r.metrics.confusion.weak.strong).toBe(1);
    expect(r.metrics.spearman).not.toBeNull();
    expect(r.thresholds).toEqual({ strong: VERDICT_THRESHOLDS.strong, possible: VERDICT_THRESHOLDS.possible });
    expect(r.cost.totalUsd).toBeCloseTo(0.1);
    expect(r.cost.avgLatencyMs).toBe(7000);
    expect(r.models).toEqual(["claude-opus-5-5"]);
  });

  it("measures prefilter recall: wanted jobs inside the top N", () => {
    const { prefilter } = result().metrics;
    expect(prefilter.topN).toBe(PREFILTER.topN);
    expect(prefilter.positives).toBe(3);
    expect(prefilter.inTopN).toBe(2);
  });

  it("prints a report with the matrix, the sweep and the errors", () => {
    const report = formatScoreEvalReport(result());
    expect(report).toContain("Accuracy (verdict = your label):  60%");
    expect(report).toMatch(/label \\ app\s+strong\s+possible\s+weak/);
    expect(report).toContain("Prefilter: 2 of 3");
    expect(report).toContain("1 job(s) failed: 9 (timeout)");
  });
});

describe("results files", () => {
  let dir: string | null = null;
  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
    dir = null;
  });

  it("names files by time and kind", () => {
    expect(resultFileName({ createdAt: "2026-12-24T10:00:05.123Z", kind: "score" })).toBe("2026-12-24T10-00-05Z.score.json");
  });

  it("writes results and lists them newest first, skipping files that do not parse", async () => {
    dir = await mkdtemp(join(tmpdir(), "results-"));
    await writeResult(dir, result());
    await writeResult(dir, { ...result(), createdAt: "2026-12-25T10:00:00.000Z" });
    await writeFile(join(dir, "broken.json"), "{", "utf8");
    const { results, invalid } = await listResults(dir);
    expect(results.map((r) => r.createdAt)).toEqual(["2026-12-25T10:00:00.000Z", "2026-12-24T10:00:00.000Z"]);
    expect(invalid).toEqual(["broken.json"]);
    expect(await listResults(join(dir, "missing"))).toEqual({ results: [], invalid: [] });
  });
});
