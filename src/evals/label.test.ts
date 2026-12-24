import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { SCORE_LABELING } from "@config/evals";
import type { Verdict } from "@/pipeline/score";
import { SAMPLE_JOB } from "../../tests/fixtures/jobs/postings";
import { parseLabelAnswer, planLabelQueue, renderLabelCard, stratumOf, type LabelCandidate } from "./label";
import { appendLabel, descriptionHash, parseScoreDataset, readScoreDataset, removeLastLabel, type ScoreLabel } from "./score-dataset";

function candidates(counts: Partial<Record<Verdict | "unscored", number>>): LabelCandidate[] {
  let id = 1;
  return Object.entries(counts).flatMap(([stratum, count]) =>
    Array.from({ length: count ?? 0 }, () => ({ id: id++, verdict: stratum === "unscored" ? null : (stratum as Verdict) })),
  );
}

describe("planLabelQueue", () => {
  const pool = candidates({ strong: 4, possible: 21, weak: 18, unscored: 212 });
  const stratumCounts = (ids: number[]) => {
    const counts: Record<string, number> = {};
    for (const id of ids) {
      const stratum = stratumOf(pool.find((candidate) => candidate.id === id)!.verdict);
      counts[stratum] = (counts[stratum] ?? 0) + 1;
    }
    return counts;
  };

  it("fills each verdict up to its quota and the rest from unscored jobs", () => {
    const queue = planLabelQueue(pool, [], new Set());
    expect(queue).toHaveLength(SCORE_LABELING.target);
    // Only 4 strong jobs exist; their unused room goes to unscored jobs.
    expect(stratumCounts(queue)).toEqual({ strong: 4, possible: 8, weak: 8, unscored: 10 });
  });

  it("gives the same order every time, mixed across strata", () => {
    const queue = planLabelQueue(pool, [], new Set());
    expect(planLabelQueue(pool, [], new Set())).toEqual(queue);
    expect(stratumCounts(queue.slice(0, 10))).not.toEqual({ strong: 4, possible: 6 });
  });

  it("resumes: labeled and skipped jobs are left out, and quotas count earlier labels", () => {
    const first = planLabelQueue(pool, [], new Set());
    const labeled = first.slice(0, 5).map((jobId) => ({ jobId, stratum: stratumOf(pool.find((c) => c.id === jobId)!.verdict) }));
    const skipped = new Set([first[5]!]);
    const next = planLabelQueue(pool, labeled, skipped);
    expect(next).toHaveLength(SCORE_LABELING.target - 5);
    expect(next.some((id) => labeled.some((label) => label.jobId === id) || skipped.has(id))).toBe(false);
    expect(planLabelQueue(pool, first.map((jobId) => ({ jobId, stratum: "weak" as const })), new Set())).toEqual([]);
  });

  it("fills from any stratum when there are too few unscored jobs", () => {
    const small = candidates({ strong: 2, possible: 20, weak: 20, unscored: 1 });
    expect(planLabelQueue(small, [], new Set())).toHaveLength(SCORE_LABELING.target);
  });
});

describe("parseLabelAnswer", () => {
  it("reads a label with an optional note", () => {
    expect(parseLabelAnswer("s")).toEqual({ kind: "label", label: "strong", note: null });
    expect(parseLabelAnswer(" P  pay not stated ")).toEqual({ kind: "label", label: "possible", note: "pay not stated" });
    expect(parseLabelAnswer("weak")).toEqual({ kind: "label", label: "weak", note: null });
  });

  it("reads commands and rejects anything else", () => {
    expect(parseLabelAnswer("m")).toEqual({ kind: "more" });
    expect(parseLabelAnswer("k")).toEqual({ kind: "skip" });
    expect(parseLabelAnswer("u")).toEqual({ kind: "undo" });
    expect(parseLabelAnswer("q")).toEqual({ kind: "quit" });
    expect(parseLabelAnswer("")).toEqual({ kind: "invalid" });
    expect(parseLabelAnswer("x")).toEqual({ kind: "invalid" });
    expect(parseLabelAnswer("q now")).toEqual({ kind: "invalid" });
  });
});

describe("renderLabelCard", () => {
  const card = {
    id: 7,
    source: "weworkremotely" as const,
    ageDays: 3,
    normalized: SAMPLE_JOB,
    description: "x".repeat(SCORE_LABELING.previewChars + 500),
    hoursFit: "in_window" as const,
    salaryUsdHourlyMin: 55,
    salaryUsdHourlyMax: 70,
  };

  it("shows the facts and a preview, without the scorer's verdict", () => {
    const text = renderLabelCard(card, { labeled: 2, target: 30 });
    expect(text).toContain("Labeled 2 of 30 · job 7");
    expect(text).toContain("Senior Full-Stack Engineer");
    expect(text).toContain("55–70 USD / hour");
    expect(text).toContain("m shows all");
    expect(text).not.toMatch(/strong|possible|weak|score/i);
  });

  it("shows the whole description on request", () => {
    expect(renderLabelCard(card, { labeled: 0, target: 30 }, true)).toContain("x".repeat(SCORE_LABELING.previewChars + 500));
  });
});

describe("score dataset file", () => {
  let dir: string | null = null;
  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
    dir = null;
  });

  const label = (jobId: number, value: Verdict): ScoreLabel => ({
    jobId,
    label: value,
    note: null,
    title: `Job ${jobId}`,
    company: null,
    stratum: "unscored",
    descriptionSha256: descriptionHash(`text ${jobId}`),
    labeledAt: "2026-12-24T10:00:00.000Z",
  });

  it("appends, reads back and undoes labels", async () => {
    dir = await mkdtemp(join(tmpdir(), "eval-"));
    const path = join(dir, "score", "dataset.jsonl");
    expect(await readScoreDataset(path)).toEqual({ labels: [], errors: [] });
    await appendLabel(path, label(1, "strong"));
    await appendLabel(path, label(2, "weak"));
    expect((await readScoreDataset(path)).labels.map((l) => l.jobId)).toEqual([1, 2]);
    expect((await removeLastLabel(path))?.jobId).toBe(2);
    expect((await readFile(path, "utf8")).trim().split("\n")).toHaveLength(1);
    expect((await removeLastLabel(path))?.jobId).toBe(1);
    expect(await removeLastLabel(path)).toBeNull();
  });

  it("keeps the latest label of a job and reports bad lines", () => {
    const text = [JSON.stringify(label(1, "weak")), "not json", JSON.stringify({ jobId: 2 }), JSON.stringify(label(1, "strong")), ""].join("\n");
    const dataset = parseScoreDataset(text);
    expect(dataset.labels).toEqual([label(1, "strong")]);
    expect(dataset.errors.map((error) => error.line)).toEqual([2, 3]);
  });
});
