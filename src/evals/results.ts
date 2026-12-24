import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { VERDICTS } from "@/pipeline/score";
import { STRATA } from "./score-dataset";

/*
 * Eval results: one JSON file per run in evals/results, named by time and kind, so prompt
 * versions and models can be compared run against run (and /evals can show them).
 *
 * Results hold ids, titles, labels, levels and numbers, never model reasons or CV text:
 * they are meant to be committed.
 */

const verdict = z.enum(VERDICTS);
const confusion = z.record(verdict, z.record(verdict, z.number()));
const classMetrics = z.object({ precision: z.number().nullable(), recall: z.number().nullable(), support: z.number() });
const thresholds = z.object({ strong: z.number(), possible: z.number(), accuracy: z.number().nullable() });

export const ScoreEvalRowSchema = z.object({
  jobId: z.number(),
  title: z.string(),
  company: z.string().nullable(),
  label: verdict,
  stratum: z.enum(STRATA),
  score: z.number(),
  verdict,
  levels: z.object({ skills: z.string(), scope: z.string(), ai: z.string() }),
  capped: z.boolean(),
  model: z.string(),
  costUsd: z.number(),
  latencyMs: z.number(),
  /** Place in the prefilter ranking at eval time; null when the job has no embedding or is no longer passed and fresh. */
  prefilterPosition: z.number().nullable(),
  prefilterRank: z.number().nullable(),
  /** The posting changed after it was labeled. */
  changedSinceLabel: z.boolean(),
});
export type ScoreEvalRow = z.infer<typeof ScoreEvalRowSchema>;

export const ScoreEvalResultSchema = z.object({
  kind: z.literal("score"),
  createdAt: z.string(),
  promptVersion: z.string(),
  requestedModel: z.string(),
  models: z.array(z.string()),
  thresholds: z.object({ strong: z.number(), possible: z.number() }),
  labeled: z.number(),
  evaluated: z.number(),
  metrics: z.object({
    accuracy: z.number().nullable(),
    spearman: z.number().nullable(),
    offByTwo: z.number(),
    confusion,
    perClass: z.record(verdict, classMetrics),
    thresholdSweep: z.object({ current: thresholds, best: thresholds }),
    prefilter: z.object({
      topN: z.number(),
      positives: z.number(),
      inTopN: z.number(),
      recall: z.number().nullable(),
      spearman: z.number().nullable(),
    }),
  }),
  cost: z.object({ totalUsd: z.number(), avgUsd: z.number().nullable(), avgLatencyMs: z.number().nullable() }),
  rows: z.array(ScoreEvalRowSchema),
  errors: z.array(z.object({ jobId: z.number(), error: z.string() })),
});
export type ScoreEvalResult = z.infer<typeof ScoreEvalResultSchema>;

export const ExtractFieldResultSchema = z.object({ field: z.string(), correct: z.number(), total: z.number(), accuracy: z.number().nullable() });

export const ExtractEvalResultSchema = z.object({
  kind: z.literal("extract"),
  createdAt: z.string(),
  promptVersion: z.string(),
  requestedModel: z.string(),
  models: z.array(z.string()),
  cases: z.number(),
  overall: z.object({ correct: z.number(), total: z.number(), accuracy: z.number().nullable() }),
  fields: z.array(ExtractFieldResultSchema),
  skillsF1Mean: z.number().nullable(),
  perCase: z.array(
    z.object({
      id: z.string(),
      correct: z.number(),
      total: z.number(),
      mismatches: z.array(z.object({ field: z.string(), expected: z.unknown(), actual: z.unknown() })),
    }),
  ),
  cost: z.object({ totalUsd: z.number(), avgUsd: z.number().nullable(), avgLatencyMs: z.number().nullable() }),
  errors: z.array(z.object({ id: z.string(), error: z.string() })),
});
export type ExtractEvalResult = z.infer<typeof ExtractEvalResultSchema>;

export const EvalResultSchema = z.discriminatedUnion("kind", [ScoreEvalResultSchema, ExtractEvalResultSchema]);
export type EvalResult = z.infer<typeof EvalResultSchema>;

/** "2026-12-24T10:00:00.000Z" → "2026-12-24T10-00-00Z.score.json": sortable, and valid on every file system. */
export function resultFileName(result: Pick<EvalResult, "createdAt" | "kind">): string {
  return `${result.createdAt.replace(/\.\d+Z$/, "Z").replace(/:/g, "-")}.${result.kind}.json`;
}

export async function writeResult(dir: string, result: EvalResult): Promise<string> {
  await mkdir(dir, { recursive: true });
  const path = join(dir, resultFileName(result));
  await writeFile(path, `${JSON.stringify(EvalResultSchema.parse(result), null, 2)}\n`, "utf8");
  return path;
}

/** Every valid result in the folder, newest first. Files that do not parse are counted, not thrown. */
export async function listResults(dir: string): Promise<{ results: EvalResult[]; invalid: string[] }> {
  let names: string[];
  try {
    names = (await readdir(dir)).filter((name) => name.endsWith(".json"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { results: [], invalid: [] };
    throw error;
  }
  const results: EvalResult[] = [];
  const invalid: string[] = [];
  for (const name of names) {
    try {
      const parsed = EvalResultSchema.safeParse(JSON.parse(await readFile(join(dir, name), "utf8")));
      if (parsed.success) results.push(parsed.data);
      else invalid.push(name);
    } catch {
      invalid.push(name);
    }
  }
  results.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return { results, invalid };
}
