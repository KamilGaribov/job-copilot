import {
  CANDIDATE,
  HOURS,
  HOURS_PER_PERIOD,
  MAX_POSTING_AGE_DAYS,
  MIN_USD_PER_HOUR,
  REGION_POLICY,
  REJECTED_EMPLOYMENT,
  REJECTED_REMOTE,
  REJECTED_SENIORITY,
  USD_PER_UNIT,
} from "@config/filters";
import type { HoursFit, NormalizedJob } from "@/schemas/job";
import { formatUtcOffsets } from "@/sources/parse";
import { postingAgeDays } from "./prescreen";
import { convertClock, dailyOverlapMinutes, formatClock, parseClock, resolveTimeZone, utcOffsetMinutes } from "./timezones";

/*
 * Hard filters: pure code over the normalized facts, no LLM.
 *
 * Each rule rejects only what the posting states; a value the posting does not give
 * passes (spec 7.3). Rules that cannot decide, but see something worth a look, add a
 * warning instead. All thresholds live in config/filters.ts.
 */

export interface FilterInput {
  job: NormalizedJob;
  postedAt: Date | null;
}

export interface FilterResult {
  passed: boolean;
  /** Why the job was rejected. Empty when it passed. */
  reasons: string[];
  /** Passed, but something the user should check. */
  warnings: string[];
  hoursFit: HoursFit;
  /** Stated pay in USD per hour; null when not stated or not convertible. */
  usdPerHour: { min: number | null; max: number | null } | null;
}

interface RuleOutcome {
  reason?: string;
  warning?: string;
}

const minutes = (clock: string) => parseClock(clock) ?? 0;

export function checkRemote(job: NormalizedJob): RuleOutcome {
  if (!REJECTED_REMOTE.includes(job.remote)) return {};
  return { reason: job.remote === "hybrid" ? "Hybrid role (remote only)" : "On-site role" };
}

export function checkRegion(job: NormalizedJob): RuleOutcome {
  const regions = job.allowedRegions;
  const countries = job.allowedCountries;
  if (regions.length === 0 && countries.length === 0) return {};
  if (countries.includes(CANDIDATE.countryCode)) return {};
  if (regions.some((region) => REGION_POLICY[region] === "includes")) return {};

  const stated = job.locationRestrictions ?? [...regions, ...countries].join(", ");
  const ambiguous = regions.filter((region) => REGION_POLICY[region] === "ambiguous");
  if (ambiguous.length > 0) {
    return { warning: `Location "${stated}" may not include ${CANDIDATE.countryName}.` };
  }
  return { reason: `Location limited to ${stated}` };
}

export function checkCandidateTimeZones(job: NormalizedJob, at: Date): RuleOutcome {
  const { minUtcOffset, maxUtcOffset } = job.candidateTimeZones;
  if (minUtcOffset === null && maxUtcOffset === null) return {};
  const low = Math.min(minUtcOffset ?? -12, maxUtcOffset ?? 14);
  const high = Math.max(minUtcOffset ?? -12, maxUtcOffset ?? 14);
  const own = utcOffsetMinutes(CANDIDATE.timeZone, at) / 60;
  const range = formatUtcOffsets([low, high]) ?? "";
  if (own >= low && own <= high) return {};
  const tolerance = HOURS.candidateRangeToleranceHours;
  if (own >= low - tolerance && own <= high + tolerance) {
    return { warning: `Asks for candidates in ${range}; Baku is just outside.` };
  }
  return { reason: `Candidates must be in ${range}` };
}

/**
 * The hours rule (config HOURS):
 * - flexible or not stated: pass, ranked first and second.
 * - fixed hours: the workday must start between 08:00 and 13:00 Baku time.
 * - overlap: the required overlap must fit inside 08:00–21:00 Baku time.
 * Times are converted on the given date, so daylight saving in the posting's zone counts.
 */
export function checkHours(job: NormalizedJob, at: Date): RuleOutcome & { fit: HoursFit } {
  const hours = job.workingHours;
  if (hours.kind === "flexible") return { fit: "flexible" };
  if (hours.kind === "not_stated") return { fit: "not_stated" };

  const zone = resolveTimeZone(hours.timeZone);
  if (!zone) {
    const warning = hours.timeZone
      ? `Working hours in a time zone that could not be read ("${hours.timeZone}").`
      : "Working hours stated without a time zone.";
    return { fit: "unclear", warning };
  }

  const start = parseClock(hours.start) ?? minutes(HOURS.assumedBusinessHours.from);
  const end =
    parseClock(hours.end) ?? (parseClock(hours.start) !== null ? start + 8 * 60 : minutes(HOURS.assumedBusinessHours.to));
  const startHere = convertClock(start, zone, CANDIDATE.timeZone, at);
  const endHere = convertClock(end, zone, CANDIDATE.timeZone, at);
  const stated = `${formatClock(start)}–${formatClock(end)} ${hours.timeZone}`;
  const local = `${formatClock(startHere)}–${formatClock(endHere)} Baku time`;

  if (hours.kind === "fixed") {
    const window = HOURS.fixedStartWindow;
    if (startHere >= minutes(window.from) && startHere <= minutes(window.to)) return { fit: "in_window" };
    return { fit: "out_of_window", reason: `Fixed hours ${stated} are ${local}` };
  }

  const needed = (hours.overlapHours ?? HOURS.defaultOverlapHours) * 60;
  const workday = { from: minutes(HOURS.workdayWindow.from), to: minutes(HOURS.workdayWindow.to) };
  const available = dailyOverlapMinutes({ from: startHere, to: endHere }, workday);
  if (available >= needed) return { fit: "in_window" };
  return {
    fit: "out_of_window",
    reason: `Needs ${needed / 60} h overlap with ${stated} (${local}); only ${Math.max(0, available) / 60} h fall within ${HOURS.workdayWindow.from}–${HOURS.workdayWindow.to}`,
  };
}

export function checkSeniority(job: NormalizedJob): RuleOutcome {
  if (REJECTED_SENIORITY.includes(job.seniority)) return { reason: "Junior role" };
  if (REJECTED_EMPLOYMENT.includes(job.employmentType)) return { reason: "Internship" };
  return {};
}

const round = (value: number) => Math.round(value * 100) / 100;

/** Stated pay → USD per hour, using the approximate rates in config. */
export function toUsdPerHour(job: NormalizedJob): FilterResult["usdPerHour"] {
  const { salaryMin, salaryMax, salaryCurrency, salaryPeriod } = job;
  if ((salaryMin === null && salaryMax === null) || !salaryPeriod || !salaryCurrency) return null;
  const rate = USD_PER_UNIT[salaryCurrency];
  if (rate === undefined) return null;
  const convert = (value: number | null) => (value === null ? null : round((value * rate) / HOURS_PER_PERIOD[salaryPeriod]));
  return { min: convert(salaryMin), max: convert(salaryMax) };
}

export function checkPay(job: NormalizedJob): RuleOutcome & { usdPerHour: FilterResult["usdPerHour"] } {
  if (job.salaryMin === null && job.salaryMax === null) return { usdPerHour: null };
  const usdPerHour = toUsdPerHour(job);
  if (!usdPerHour) {
    const what = !job.salaryPeriod ? "without a period" : `in ${job.salaryCurrency ?? "an unknown currency"}`;
    return { usdPerHour, warning: `Pay is stated ${what}, so it could not be compared with the minimum.` };
  }
  // The top of the range: a job is only rejected if even its best stated pay is too low.
  const top = usdPerHour.max ?? usdPerHour.min;
  if (top !== null && top < MIN_USD_PER_HOUR) {
    return { usdPerHour, reason: `Pay up to $${top}/h is below the $${MIN_USD_PER_HOUR}/h minimum` };
  }
  return { usdPerHour };
}

export function checkFreshness(postedAt: Date | null, now: Date): RuleOutcome {
  if (!postedAt) return {};
  const age = postingAgeDays(postedAt, now);
  return age > MAX_POSTING_AGE_DAYS ? { reason: `Posted ${age} days ago (limit ${MAX_POSTING_AGE_DAYS})` } : {};
}

export function evaluateHardFilters(input: FilterInput, now: Date = new Date()): FilterResult {
  const { job } = input;
  const hours = checkHours(job, now);
  const pay = checkPay(job);
  const outcomes: RuleOutcome[] = [
    checkFreshness(input.postedAt, now),
    checkRemote(job),
    checkRegion(job),
    checkCandidateTimeZones(job, now),
    hours,
    checkSeniority(job),
    pay,
  ];
  const reasons = outcomes.flatMap((outcome) => (outcome.reason ? [outcome.reason] : []));
  const warnings = outcomes.flatMap((outcome) => (outcome.warning ? [outcome.warning] : []));
  return { passed: reasons.length === 0, reasons, warnings, hoursFit: hours.fit, usdPerHour: pay.usdPerHour };
}
