import { SOURCE_LABELS } from "@config/sources";
import type { JobSource } from "@/db/schema";
import type { LlmClient } from "@/llm/client";
import {
  buildJobNormalizeUserContent,
  JOB_NORMALIZE_PROMPT_VERSION,
  JOB_NORMALIZE_SYSTEM,
} from "@/prompts/job-normalize.v1";
import { JobSchema, type NormalizedJob } from "@/schemas/job";
import { uniqueStrings } from "./profile";

export interface NormalizeInput {
  source: JobSource;
  title: string | null;
  company: string | null;
  location: string | null;
  postedAt: Date | null;
  sourceFields: Record<string, string>;
  description: string;
}

export interface NormalizeResult {
  job: NormalizedJob;
  /** Corrections code made to the model's output, shown next to the job. */
  warnings: string[];
  model: string;
  promptVersion: string;
  costUsd: number;
  latencyMs: number;
  llmCallId: number | null;
}

const MAX_SKILLS = 15;
const MAX_SUMMARY_CHARS = 400;

// \s also matches the no-break space some boards put between thousands.
const NUMBER = /(\d{1,3}(?:[,.\s]\d{3})+|\d+(?:[.,]\d+)?)/.source;
/** k, m, and the Indian lakh (100,000) and crore (10,000,000): "₹12–18 LPA". */
const SUFFIX = "(crores?|cr|lakhs?|lpa|l|mn|m|k)";
// A number ends where the digits end: "248,000zł" has no word boundary before the currency.
const SINGLE = new RegExp(`${NUMBER}\\s*${SUFFIX}?(?!\\d)`, "gi");
/** "120–150k": the suffix after a range belongs to both ends. */
const RANGE = new RegExp(`${NUMBER}\\s*[-–—]\\s*[$€£₹]?${NUMBER}\\s*${SUFFIX}(?![a-z])`, "gi");

const SCALES: Record<string, number> = { k: 1e3, m: 1e6, mn: 1e6, l: 1e5, lpa: 1e5, lakh: 1e5, lakhs: 1e5, cr: 1e7, crore: 1e7, crores: 1e7 };
const scaleOf = (suffix: string | undefined) => (suffix ? (SCALES[suffix.toLowerCase()] ?? 1) : 1);

/** "120.000" and "120 000" are thousands; "45,50" and "45.5" are decimals. */
function readNumber(digits: string): number {
  return /^\d{1,3}(?:[,.\s]\d{3})+$/.test(digits) ? Number(digits.replace(/[,.\s]/g, "")) : Number(digits.replace(",", "."));
}

/**
 * Every number written in the text, as plain values, so a figure matches however the
 * posting writes it: "120k", "120,000", "120.000" and "120 000" all give 120000.
 */
export function numbersInText(text: string): Set<number> {
  const found = new Set<number>();
  const add = (value: number) => {
    if (Number.isFinite(value)) found.add(value);
  };
  for (const match of text.matchAll(SINGLE)) {
    const value = readNumber(match[1] ?? "");
    add(value);
    add(value * scaleOf(match[2]));
  }
  for (const match of text.matchAll(RANGE)) add(readNumber(match[1] ?? "") * scaleOf(match[3]));
  return found;
}

/** Is this pay figure written in the posting? Exact, apart from rounding. */
export function isStatedAmount(value: number, stated: Set<number>): boolean {
  for (const number of stated) {
    if (Math.abs(number - value) <= Math.max(0.005, value * 0.0005)) return true;
  }
  return false;
}

const isOffset = (value: number | null) => value !== null && Number.isFinite(value) && value >= -12 && value <= 14;

/**
 * Tidy the model's output and check what can be checked against the posting.
 * The salary check is the important one: the pay filter rejects jobs on it, so a
 * hallucinated (or injected-but-absent) figure must not survive.
 */
export function cleanNormalizedJob(raw: NormalizedJob, input: NormalizeInput): { job: NormalizedJob; warnings: string[] } {
  const warnings: string[] = [];
  const postingText = [input.title, input.location, ...Object.values(input.sourceFields), input.description].join("\n");
  const stated = numbersInText(postingText);

  let { salaryMin, salaryMax, salaryCurrency, salaryPeriod } = raw;
  const amounts = [salaryMin, salaryMax].filter((value): value is number => value !== null);
  if (amounts.some((value) => !(value > 0))) {
    salaryMin = salaryMax = null;
  } else if (amounts.length > 0 && !amounts.every((value) => isStatedAmount(value, stated))) {
    warnings.push(`Ignored a salary the posting does not state (${amounts.join("–")} ${salaryCurrency ?? ""}).`.replace(" )", ")"));
    salaryMin = salaryMax = null;
  }
  if (salaryMin !== null && salaryMax !== null && salaryMin > salaryMax) [salaryMin, salaryMax] = [salaryMax, salaryMin];
  if (salaryMin === null && salaryMax === null) {
    salaryCurrency = null;
    salaryPeriod = null;
  }

  const { minUtcOffset, maxUtcOffset } = raw.candidateTimeZones;
  const overlap = raw.workingHours.overlapHours;

  const job: NormalizedJob = {
    ...raw,
    title: raw.title.trim() || input.title?.trim() || "Untitled",
    // The board's own company field is more reliable than a model's reading of the prose.
    company: input.company?.trim() || raw.company?.trim() || null,
    locationRestrictions: raw.locationRestrictions?.trim() || null,
    allowedRegions: [...new Set(raw.allowedRegions)],
    allowedCountries: uniqueStrings(raw.allowedCountries.map((code) => code.trim().toUpperCase())).filter((code) =>
      /^[A-Z]{2}$/.test(code),
    ),
    timezoneConstraint: raw.timezoneConstraint?.trim() || null,
    workingHours: {
      ...raw.workingHours,
      overlapHours: overlap !== null && Number.isFinite(overlap) && overlap > 0 && overlap <= 24 ? overlap : null,
    },
    candidateTimeZones: {
      minUtcOffset: isOffset(minUtcOffset) ? minUtcOffset : null,
      maxUtcOffset: isOffset(maxUtcOffset) ? maxUtcOffset : null,
    },
    salaryMin,
    salaryMax,
    salaryCurrency: salaryCurrency?.trim().toUpperCase() || null,
    salaryPeriod,
    mustHaveSkills: uniqueStrings(raw.mustHaveSkills).slice(0, MAX_SKILLS),
    niceToHaveSkills: uniqueStrings(raw.niceToHaveSkills).slice(0, MAX_SKILLS),
    summary: raw.summary.trim().slice(0, MAX_SUMMARY_CHARS),
  };
  return { job, warnings };
}

export function buildNormalizeRequest(input: NormalizeInput) {
  return {
    task: "job_normalize" as const,
    promptVersion: JOB_NORMALIZE_PROMPT_VERSION,
    system: JOB_NORMALIZE_SYSTEM,
    userContent: buildJobNormalizeUserContent({ ...input, sourceLabel: SOURCE_LABELS[input.source] }),
    schema: JobSchema,
  };
}

/** One posting → JobSchema (LLM), then cleaned and checked in code. */
export async function normalizeJob(
  input: NormalizeInput,
  llm: LlmClient,
  options: { runTag?: string; jobId?: number; modelOverride?: string } = {},
): Promise<NormalizeResult> {
  const result = await llm.generateStructured({ ...buildNormalizeRequest(input), ...options });
  const { job, warnings } = cleanNormalizedJob(result.data, input);
  return {
    job,
    warnings,
    model: result.servedModel,
    promptVersion: JOB_NORMALIZE_PROMPT_VERSION,
    costUsd: result.costUsd,
    latencyMs: result.latencyMs,
    llmCallId: result.llmCallId,
  };
}
