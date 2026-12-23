import type { HoursFit } from "@/schemas/job";

/** Display helpers shared by /jobs and /jobs/new. Pure functions: no clock, no data access. */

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
