import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile, appendFile } from "node:fs/promises";
import { dirname } from "node:path";
import { z } from "zod";
import { VERDICTS } from "@/pipeline/score";

/*
 * The scoring eval's labels: one JSON line per job, appended as the candidate labels
 * (pnpm eval:label), so quitting halfway keeps every label so far.
 *
 * A line holds the job id and a hash of its description, not the posting itself: the
 * eval reads the job from the local database, and the repository does not carry
 * third-party posting texts. If a posting changes after labeling, the hash shows it.
 */

export const STRATA = [...VERDICTS, "unscored"] as const;
export type Stratum = (typeof STRATA)[number];

export const ScoreLabelSchema = z.object({
  jobId: z.number().int().positive(),
  label: z.enum(VERDICTS),
  note: z.string().nullable().default(null),
  title: z.string(),
  company: z.string().nullable(),
  /** The scorer's verdict when the job was labeled ("unscored": below the prefilter cut). */
  stratum: z.enum(STRATA),
  descriptionSha256: z.string(),
  labeledAt: z.string(),
});
export type ScoreLabel = z.infer<typeof ScoreLabelSchema>;

export function descriptionHash(description: string): string {
  return createHash("sha256").update(description).digest("hex");
}

export interface ScoreDataset {
  labels: ScoreLabel[];
  /** Lines that are not valid labels, by line number (1-based). */
  errors: { line: number; message: string }[];
}

/** Parse the JSONL text. A job labeled twice keeps its latest label. */
export function parseScoreDataset(text: string): ScoreDataset {
  const byJob = new Map<number, ScoreLabel>();
  const errors: ScoreDataset["errors"] = [];
  text.split("\n").forEach((raw, index) => {
    const line = raw.trim();
    if (!line) return;
    try {
      const parsed = ScoreLabelSchema.safeParse(JSON.parse(line));
      if (parsed.success) {
        byJob.delete(parsed.data.jobId);
        byJob.set(parsed.data.jobId, parsed.data);
      } else {
        errors.push({ line: index + 1, message: parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ") });
      }
    } catch {
      errors.push({ line: index + 1, message: "not valid JSON" });
    }
  });
  return { labels: [...byJob.values()], errors };
}

export async function readScoreDataset(path: string): Promise<ScoreDataset> {
  try {
    return parseScoreDataset(await readFile(path, "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { labels: [], errors: [] };
    throw error;
  }
}

export async function appendLabel(path: string, label: ScoreLabel): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await appendFile(path, `${JSON.stringify(ScoreLabelSchema.parse(label))}\n`, "utf8");
}

/** Undo: drop the last label line. Returns the label removed, or null when there is none. */
export async function removeLastLabel(path: string): Promise<ScoreLabel | null> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  const lines = text.split("\n").filter((line) => line.trim() !== "");
  const last = lines.pop();
  if (last === undefined) return null;
  await writeFile(path, lines.length > 0 ? `${lines.join("\n")}\n` : "", "utf8");
  const parsed = ScoreLabelSchema.safeParse(JSON.parse(last));
  return parsed.success ? parsed.data : null;
}
