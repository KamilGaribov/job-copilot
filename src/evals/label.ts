import { SCORE_LABELING } from "@config/evals";
import { SOURCE_LABELS } from "@config/sources";
import { formatAge, formatStatedPay, formatUsdPerHour, HOURS_LABELS } from "@/app/jobs/format";
import type { JobSource } from "@/db/schema";
import type { Verdict } from "@/pipeline/score";
import type { HoursFit, NormalizedJob } from "@/schemas/job";
import type { ScoreLabel, Stratum } from "./score-dataset";

/*
 * The labeling session (pnpm eval:label): which job to show next, how it looks in the
 * terminal, and what the typed answer means. The loop itself is in scripts/eval-label.ts.
 */

export interface LabelCandidate {
  id: number;
  /** The scorer's current verdict, or null when the job was never scored. */
  verdict: Verdict | null;
}

export const stratumOf = (verdict: Verdict | null): Stratum => verdict ?? "unscored";

/** FNV-1a: a stable pseudo-random order, so a resumed session shows the same jobs. */
function stableHash(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash;
}

const byHash = (a: LabelCandidate, b: LabelCandidate) => stableHash(`label:${a.id}`) - stableHash(`label:${b.id}`);

/**
 * The jobs still to label, in the order to show them. Each verdict stratum is filled up to
 * its quota (config/evals.ts) and the rest of the target comes from jobs never scored;
 * a stratum with too few jobs leaves its room to the others. Jobs already labeled or
 * skipped in this session are left out. The order mixes the strata, so the candidate
 * cannot guess the scorer's verdict from the position.
 */
export function planLabelQueue(
  candidates: readonly LabelCandidate[],
  labeled: readonly Pick<ScoreLabel, "jobId" | "stratum">[],
  skipped: ReadonlySet<number>,
  target: number = SCORE_LABELING.target,
): number[] {
  const done = new Set(labeled.map((label) => label.jobId));
  let room = target - labeled.length;
  if (room <= 0) return [];

  const open = candidates.filter((candidate) => !done.has(candidate.id) && !skipped.has(candidate.id)).sort(byHash);
  const pools = new Map<Stratum, LabelCandidate[]>();
  for (const candidate of open) {
    const stratum = stratumOf(candidate.verdict);
    pools.set(stratum, [...(pools.get(stratum) ?? []), candidate]);
  }

  const chosen: LabelCandidate[] = [];
  const take = (stratum: Stratum, count: number) => {
    const pool = pools.get(stratum) ?? [];
    const taken = pool.splice(0, Math.max(0, Math.min(count, room)));
    chosen.push(...taken);
    room -= taken.length;
  };
  for (const [stratum, quota] of Object.entries(SCORE_LABELING.quotas) as [Verdict, number][]) {
    take(stratum, quota - labeled.filter((label) => label.stratum === stratum).length);
  }
  take("unscored", room);
  // Still room (too few unscored jobs): fill from whatever is left.
  for (const stratum of ["possible", "weak", "strong"] as const) take(stratum, room);

  return chosen.sort(byHash).map((candidate) => candidate.id);
}

export interface LabelCard {
  id: number;
  source: JobSource;
  ageDays: number | null;
  normalized: NormalizedJob;
  description: string;
  hoursFit: HoursFit | null;
  salaryUsdHourlyMin: number | null;
  salaryUsdHourlyMax: number | null;
}

const RULE = "─".repeat(72);

/** The job as plain text for the terminal. The scorer's verdict is not shown: labels must be blind. */
export function renderLabelCard(card: LabelCard, progress: { labeled: number; target: number }, full = false): string {
  const n = card.normalized;
  const pay = formatStatedPay(n);
  const usd = formatUsdPerHour(card.salaryUsdHourlyMin, card.salaryUsdHourlyMax);
  const list = (values: string[]) => (values.length > 0 ? values.join(", ") : "—");
  const description = card.description.trim();
  const shown = full || description.length <= SCORE_LABELING.previewChars ? description : `${description.slice(0, SCORE_LABELING.previewChars).trimEnd()}…`;

  return [
    RULE,
    `Labeled ${progress.labeled} of ${progress.target} · job ${card.id} · ${SOURCE_LABELS[card.source]} · posted ${formatAge(card.ageDays)}${card.ageDays && card.ageDays > 0 ? " ago" : ""}`,
    "",
    `  ${n.title}`,
    `  ${n.company ?? "Company not named"} · ${n.seniority} · ${n.employmentType.replace("_", " ")}${n.aiRelated ? " · AI" : ""}`,
    "",
    `  Remote:   ${n.remote}${n.locationRestrictions ? ` · ${n.locationRestrictions}` : " · no location restriction stated"}`,
    `  Hours:    ${card.hoursFit ? HOURS_LABELS[card.hoursFit] : "—"}${n.timezoneConstraint ? ` · ${n.timezoneConstraint}` : ""}`,
    `  Pay:      ${pay ? `${pay}${usd ? ` (${usd})` : ""}` : "not stated"}`,
    `  Must:     ${list(n.mustHaveSkills)}`,
    `  Nice:     ${list(n.niceToHaveSkills)}`,
    `  Summary:  ${n.summary}`,
    "",
    full || shown === description ? "Description:" : `Description (first ${SCORE_LABELING.previewChars} of ${description.length} characters; m shows all):`,
    shown,
    RULE,
  ].join("\n");
}

export const LABEL_GUIDE = `How to label (your own judgment, not the app's):
  s  strong    you would apply today
  p  possible  worth a closer look; some doubts
  w  weak      not for you
Judge the whole job as you would on a job board: skills, level, remote and hours, pay.
Add a note after the letter if you like: "p pay not stated".
Other keys: m more text · k skip · u undo the last label · q quit (labels are saved as you go).`;

export type LabelAnswer =
  | { kind: "label"; label: Verdict; note: string | null }
  | { kind: "more" | "skip" | "undo" | "quit" | "help" | "invalid" };

const LABEL_KEYS: Record<string, Verdict> = { s: "strong", strong: "strong", p: "possible", possible: "possible", w: "weak", weak: "weak" };
const COMMANDS: Record<string, "more" | "skip" | "undo" | "quit" | "help"> = { m: "more", k: "skip", u: "undo", q: "quit", "?": "help", h: "help" };

export function parseLabelAnswer(input: string): LabelAnswer {
  const trimmed = input.trim();
  const [first = "", ...rest] = trimmed.split(/\s+/);
  const key = first.toLowerCase();
  const label = LABEL_KEYS[key];
  if (label) {
    const note = rest.join(" ").trim();
    return { kind: "label", label, note: note === "" ? null : note.slice(0, 300) };
  }
  const command = COMMANDS[key];
  return command && rest.length === 0 ? { kind: command } : { kind: "invalid" };
}
