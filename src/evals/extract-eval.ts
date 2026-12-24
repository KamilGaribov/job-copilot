import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { SKILLS_F1_PASS } from "@config/evals";
import { INGEST_SOURCES } from "@config/sources";
import { mapWithConcurrency } from "@/lib/concurrency";
import type { LlmClient } from "@/llm/client";
import { describeError } from "@/llm/errors";
import { normalizeJob, type NormalizeInput } from "@/pipeline/normalize";
import { JOB_NORMALIZE_PROMPT_VERSION } from "@/prompts/job-normalize.v1";
import { EMPLOYMENT_TYPES, HOURS_KINDS, REGIONS, REMOTE_TYPES, SALARY_PERIODS, SENIORITY, type NormalizedJob } from "@/schemas/job";
import type { ExtractEvalResult } from "./results";

/*
 * pnpm eval:extract: run job normalization on hand-checked postings and compare field by
 * field with the expected values.
 *
 * Each case lists only the fields it checks, so a case about salaries does not fail on a
 * title nobody checked. The rules per field say what "correct" means: exact for enums,
 * numbers and booleans; case-insensitive for names; "stated or not" for free-text fields
 * whose wording can vary; set equality for regions and countries; F1 for skill lists.
 */

type Rule = "exact" | "text" | "stated" | "set" | "skills";

export const EXTRACT_FIELDS = {
  title: "text",
  company: "text",
  seniority: "exact",
  remote: "exact",
  locationRestrictions: "stated",
  allowedRegions: "set",
  allowedCountries: "set",
  timezoneConstraint: "stated",
  "workingHours.kind": "exact",
  "workingHours.start": "exact",
  "workingHours.end": "exact",
  "workingHours.overlapHours": "exact",
  "candidateTimeZones.minUtcOffset": "exact",
  "candidateTimeZones.maxUtcOffset": "exact",
  employmentType: "exact",
  salaryMin: "exact",
  salaryMax: "exact",
  salaryCurrency: "exact",
  salaryPeriod: "exact",
  mustHaveSkills: "skills",
  aiRelated: "exact",
} as const satisfies Record<string, Rule>;
export type ExtractField = keyof typeof EXTRACT_FIELDS;

const hhmm = z.string().regex(/^\d{2}:\d{2}$/).nullable();

/** Expected values per field; "stated" fields take true/false (is there a value at all). */
const ExpectedSchema = z
  .object({
    title: z.string(),
    company: z.string().nullable(),
    seniority: z.enum(SENIORITY),
    remote: z.enum(REMOTE_TYPES),
    locationRestrictions: z.boolean(),
    allowedRegions: z.array(z.enum(REGIONS)),
    allowedCountries: z.array(z.string().length(2)),
    timezoneConstraint: z.boolean(),
    "workingHours.kind": z.enum(HOURS_KINDS),
    "workingHours.start": hhmm,
    "workingHours.end": hhmm,
    "workingHours.overlapHours": z.number().nullable(),
    "candidateTimeZones.minUtcOffset": z.number().nullable(),
    "candidateTimeZones.maxUtcOffset": z.number().nullable(),
    employmentType: z.enum(EMPLOYMENT_TYPES),
    salaryMin: z.number().nullable(),
    salaryMax: z.number().nullable(),
    salaryCurrency: z.string().nullable(),
    salaryPeriod: z.enum(SALARY_PERIODS).nullable(),
    mustHaveSkills: z.array(z.string()),
    aiRelated: z.boolean(),
  } satisfies Record<ExtractField, z.ZodType>)
  .partial()
  .strict();

export const ExtractCaseSchema = z.object({
  id: z.string(),
  /** What the case tests, for whoever reads a failure. */
  note: z.string(),
  input: z.object({
    source: z.enum([...INGEST_SOURCES, "manual"]),
    title: z.string().nullable(),
    company: z.string().nullable(),
    location: z.string().nullable(),
    postedAt: z.string().nullable(),
    sourceFields: z.record(z.string(), z.string()),
    /** One string per line, so the posting stays readable in the JSON file. */
    description: z.array(z.string()),
  }),
  /** Dotted field paths ("workingHours.kind") and their expected values; only these are checked. */
  expected: ExpectedSchema.refine((value) => Object.keys(value).length > 0, "a case must check at least one field"),
});
export type ExtractCase = z.infer<typeof ExtractCaseSchema>;

export function caseInput(testCase: ExtractCase): NormalizeInput {
  const { input } = testCase;
  return { ...input, postedAt: input.postedAt ? new Date(input.postedAt) : null, description: input.description.join("\n") };
}

export async function loadExtractCases(dir: string): Promise<ExtractCase[]> {
  const names = (await readdir(dir)).filter((name) => name.endsWith(".json")).sort();
  return Promise.all(
    names.map(async (name) => {
      const parsed = ExtractCaseSchema.safeParse(JSON.parse(await readFile(join(dir, name), "utf8")));
      if (!parsed.success) throw new Error(`${name}: ${parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ")}`);
      return parsed.data;
    }),
  );
}

// ---------------------------------------------------------------------------
// Comparison
// ---------------------------------------------------------------------------

function valueAt(job: NormalizedJob, path: string): unknown {
  return path.split(".").reduce<unknown>((value, key) => (value && typeof value === "object" ? (value as Record<string, unknown>)[key] : undefined), job);
}

const normalizeText = (value: string) => value.toLowerCase().replace(/\s+/g, " ").replace(/[.,;:!]+$/, "").trim();

/** "Node.js", "node js" and "NodeJS" are the same skill; so are "Next.js" and "Next". */
export function skillKey(skill: string): string {
  const key = skill.toLowerCase().replace(/[^a-z0-9+#]/g, "");
  return key.length > 4 && key.endsWith("js") ? key.slice(0, -2) : key;
}

export function skillsF1(expected: readonly string[], actual: readonly string[]): number {
  const want = new Set(expected.map(skillKey));
  const got = new Set(actual.map(skillKey));
  if (want.size === 0 && got.size === 0) return 1;
  const hits = [...got].filter((key) => want.has(key)).length;
  if (hits === 0) return 0;
  const precision = hits / got.size;
  const recall = hits / want.size;
  return (2 * precision * recall) / (precision + recall);
}

export interface FieldCheck {
  field: ExtractField;
  correct: boolean;
  expected: unknown;
  actual: unknown;
  /** Only for mustHaveSkills. */
  f1?: number;
}

export function compareCase(expected: ExtractCase["expected"], actual: NormalizedJob): FieldCheck[] {
  return (Object.entries(expected) as [ExtractField, unknown][]).map(([field, want]) => {
    const got = valueAt(actual, field);
    const rule: Rule = EXTRACT_FIELDS[field];
    switch (rule) {
      case "stated": {
        const stated = typeof got === "string" && got.trim() !== "";
        return { field, correct: stated === want, expected: want ? "stated" : "not stated", actual: got ?? null };
      }
      case "text": {
        const correct = want === null ? got === null : typeof got === "string" && normalizeText(got) === normalizeText(want as string);
        return { field, correct, expected: want, actual: got ?? null };
      }
      case "set": {
        const a = new Set((want as string[]).map((value) => value.toUpperCase()));
        const b = new Set(((got as string[] | undefined) ?? []).map((value) => value.toUpperCase()));
        return { field, correct: a.size === b.size && [...a].every((value) => b.has(value)), expected: want, actual: got ?? [] };
      }
      case "skills": {
        const f1 = skillsF1(want as string[], (got as string[] | undefined) ?? []);
        return { field, correct: f1 >= SKILLS_F1_PASS, expected: want, actual: got ?? [], f1 };
      }
      default:
        return { field, correct: got === want, expected: want, actual: got ?? null };
    }
  });
}

// ---------------------------------------------------------------------------
// Running
// ---------------------------------------------------------------------------

export interface ExtractCaseRun {
  id: string;
  checks: FieldCheck[];
  model: string;
  costUsd: number;
  latencyMs: number;
}

export async function runExtractEval(
  llm: LlmClient,
  cases: readonly ExtractCase[],
  options: { runTag: string; modelOverride?: string; concurrency?: number; onCase?: (run: ExtractCaseRun) => void; onError?: (id: string, error: unknown) => void },
): Promise<{ runs: ExtractCaseRun[]; errors: { id: string; error: string }[] }> {
  const runs: ExtractCaseRun[] = [];
  const errors: { id: string; error: string }[] = [];
  const evaluate = async (testCase: ExtractCase) => {
    try {
      const result = await normalizeJob(caseInput(testCase), llm, { runTag: options.runTag, modelOverride: options.modelOverride });
      const run = { id: testCase.id, checks: compareCase(testCase.expected, result.job), model: result.model, costUsd: result.costUsd, latencyMs: result.latencyMs };
      runs.push(run);
      options.onCase?.(run);
    } catch (error) {
      errors.push({ id: testCase.id, error: describeError(error) });
      options.onError?.(testCase.id, error);
    }
  };
  // The system prompt is the cached prefix: the first call writes it, the rest read it.
  const [first, ...rest] = cases;
  if (first) await evaluate(first);
  await mapWithConcurrency(rest, options.concurrency ?? 4, evaluate);
  runs.sort((a, b) => a.id.localeCompare(b.id));
  return { runs, errors };
}

const mean = (values: readonly number[]) => (values.length > 0 ? values.reduce((sum, value) => sum + value, 0) / values.length : null);

export function buildExtractEvalResult(input: {
  runs: readonly ExtractCaseRun[];
  errors: readonly { id: string; error: string }[];
  createdAt: string;
  requestedModel: string;
}): ExtractEvalResult {
  const checks = input.runs.flatMap((run) => run.checks);
  const fields = (Object.keys(EXTRACT_FIELDS) as ExtractField[])
    .map((field) => {
      const forField = checks.filter((check) => check.field === field);
      const correct = forField.filter((check) => check.correct).length;
      return { field, correct, total: forField.length, accuracy: forField.length > 0 ? correct / forField.length : null };
    })
    .filter((field) => field.total > 0);
  const correct = checks.filter((check) => check.correct).length;
  return {
    kind: "extract",
    createdAt: input.createdAt,
    promptVersion: JOB_NORMALIZE_PROMPT_VERSION,
    requestedModel: input.requestedModel,
    models: [...new Set(input.runs.map((run) => run.model))].sort(),
    cases: input.runs.length,
    overall: { correct, total: checks.length, accuracy: checks.length > 0 ? correct / checks.length : null },
    fields,
    skillsF1Mean: mean(checks.flatMap((check) => (check.f1 === undefined ? [] : [check.f1]))),
    perCase: input.runs.map((run) => ({
      id: run.id,
      correct: run.checks.filter((check) => check.correct).length,
      total: run.checks.length,
      mismatches: run.checks.filter((check) => !check.correct).map(({ field, expected, actual }) => ({ field, expected, actual })),
    })),
    cost: {
      totalUsd: input.runs.reduce((sum, run) => sum + run.costUsd, 0),
      avgUsd: mean(input.runs.map((run) => run.costUsd)),
      avgLatencyMs: mean(input.runs.map((run) => run.latencyMs)),
    },
    errors: [...input.errors],
  };
}

const pct = (value: number | null) => (value === null ? "—" : `${Math.round(value * 100)}%`);

export function formatExtractEvalReport(result: ExtractEvalResult): string {
  const lines = [
    `Extraction eval · ${result.promptVersion} · ${result.models.join(", ") || result.requestedModel} · ${result.cases} cases`,
    "",
    `Overall: ${result.overall.correct} of ${result.overall.total} checked fields correct (${pct(result.overall.accuracy)})`,
    `Must-have skills: mean F1 ${result.skillsF1Mean === null ? "—" : result.skillsF1Mean.toFixed(2)} (correct at ≥ ${SKILLS_F1_PASS})`,
    "",
    ...result.fields.map((field) => `${field.field.padEnd(34)} ${String(field.correct).padStart(2)}/${String(field.total).padEnd(2)} ${pct(field.accuracy).padStart(5)}`),
  ];
  const failures = result.perCase.filter((run) => run.mismatches.length > 0);
  if (failures.length > 0) {
    lines.push("", "Mismatches:");
    for (const run of failures) {
      for (const mismatch of run.mismatches) {
        lines.push(`  ${run.id} · ${mismatch.field}: expected ${JSON.stringify(mismatch.expected)}, got ${JSON.stringify(mismatch.actual)}`);
      }
    }
  }
  lines.push("", `Cost: $${result.cost.totalUsd.toFixed(4)} total, ${result.cost.avgLatencyMs === null ? "—" : `${(result.cost.avgLatencyMs / 1000).toFixed(1)} s`} average latency`);
  if (result.errors.length > 0) lines.push(`! ${result.errors.length} case(s) failed: ${result.errors.map((error) => `${error.id} (${error.error})`).join("; ")}`);
  return lines.join("\n");
}
