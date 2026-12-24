import type { HoursFit } from "@/schemas/job";

/** Display helpers shared by /jobs, /jobs/[id], /jobs/new and /tracker. Pure functions: no clock, no data access. */

export const HOURS_LABELS: Record<HoursFit, string> = {
  flexible: "Flexible",
  not_stated: "Not stated",
  unclear: "Unclear",
  in_window: "Fixed, fits",
  out_of_window: "Outside hours",
};

export const HOURS_HINTS: Record<HoursFit, string> = {
  flexible: "The posting says hours are flexible or async.",
  not_stated: "The posting says nothing about working hours.",
  unclear: "Hours are stated, but the time zone could not be read.",
  in_window: "Fixed hours or overlap that fit 08:00–13:00 start / 08:00–21:00 Baku time.",
  out_of_window: "Fixed hours or overlap outside the Baku working day.",
};

const amount = (value: number) =>
  value >= 1_000 ? `${Math.round(value / 100) / 10}k`.replace(".0k", "k") : value.toLocaleString("en-US");

/** "55–70 USD / hour", "120k EUR / year", or null when no pay is stated. */
export function formatStatedPay(job: {
  salaryMin: number | null;
  salaryMax: number | null;
  salaryCurrency: string | null;
  salaryPeriod: string | null;
}): string | null {
  const { salaryMin: min, salaryMax: max } = job;
  if (min === null && max === null) return null;
  const range = min !== null && max !== null && min !== max ? `${amount(min)}–${amount(max)}` : amount((min ?? max) as number);
  return [range, job.salaryCurrency, job.salaryPeriod ? `/ ${job.salaryPeriod}` : null].filter(Boolean).join(" ");
}

/** "≈ $55–70/h" in USD per hour, for comparing across currencies and periods. */
export function formatUsdPerHour(min: number | null, max: number | null): string | null {
  if (min === null && max === null) return null;
  const round = (value: number) => Math.round(value);
  const range = min !== null && max !== null && round(min) !== round(max) ? `${round(min)}–${round(max)}` : `${round((max ?? min) as number)}`;
  return `≈ $${range}/h`;
}

export function formatAge(days: number | null): string {
  if (days === null) return "—";
  if (days <= 0) return "today";
  return days === 1 ? "1 day" : `${days} days`;
}

export const VERDICT_LABELS = { strong: "Strong", possible: "Possible", weak: "Weak" } as const;

export const verdictVariant = (verdict: keyof typeof VERDICT_LABELS | null) =>
  verdict === "strong" ? "default" : verdict === "possible" ? "secondary" : "outline";

const DAY_MONTH = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "Asia/Baku" });

/** "Opened 24 Dec" in Baku time, or null. Formatted on the server, so the client renders the same text. */
export function formatOpened(openedAt: Date | null): string | null {
  return openedAt ? `Opened ${DAY_MONTH.format(openedAt)}` : null;
}

export function formatDate(date: Date): string {
  return DAY_MONTH.format(date);
}

export const percent = (value: number | null) => (value === null ? "—" : `${Math.round(value * 100)}%`);

/** Text for the link to a posting at its source. */
export function postingLinkLabel(source: string, sourceLabel: string): string {
  return source === "manual" ? "Original posting" : `Posting at ${sourceLabel}`;
}

export const STATUS_LABELS = {
  shortlisted: "Shortlisted",
  applied: "Applied",
  interview: "Interview",
  offer: "Offer",
  rejected: "Rejected",
  archived: "Archived",
} as const;
export type StatusKey = keyof typeof STATUS_LABELS;

export const statusVariant = (status: StatusKey) =>
  status === "offer" || status === "interview" ? "default" : status === "rejected" ? "destructive" : status === "archived" ? "ghost" : "secondary";

/** A YYYY-MM-DD follow-up date as "31 Dec"; the date has no time, so it is read as UTC. */
export function formatCalendarDate(date: string): string {
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`));
}

/** "Follow up today", "Follow up 2 days ago", "Follow up in 5 days", from a day count computed by the database. */
export function formatFollowUp(inDays: number | null): string | null {
  if (inDays === null) return null;
  if (inDays === 0) return "Follow up today";
  if (inDays < 0) return `Follow-up overdue by ${-inDays} day${inDays === -1 ? "" : "s"}`;
  return `Follow up in ${inDays} day${inDays === 1 ? "" : "s"}`;
}

const DAY_MONTH_TIME = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Baku" });

/** "24 Dec, 14:10" in Baku time. */
export function formatDateTime(date: Date): string {
  return DAY_MONTH_TIME.format(date);
}
