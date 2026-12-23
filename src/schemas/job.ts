import { z } from "zod";

/*
 * JobSchema: what the normalizer extracts from one posting.
 *
 * The .describe() texts are sent to the model as part of the JSON schema, so they
 * are prompt text too. Two principles shape the fields:
 *
 * 1. The model copies what the posting states; code does the arithmetic. Time zones,
 *    currency conversion and "does this region include Azerbaijan" are computed in
 *    src/pipeline/filters.ts from the raw facts below, because a model doing date and
 *    DST math silently gets it wrong some of the time and code does not.
 * 2. Constraints stay lenient here. A Zod rule the model breaks (a regex, a range)
 *    fails the whole call, so shapes like "09:00" are checked in code instead,
 *    where a bad value becomes "unknown" rather than a lost posting.
 *
 * Fields beyond the spec's list (allowedRegions, allowedCountries, workingHours,
 * candidateTimeZones) exist so the hours and region rules can run as plain code.
 */

export const SENIORITY = ["junior", "mid", "senior", "lead", "unknown"] as const;
export const REMOTE_TYPES = ["full", "hybrid", "onsite", "unknown"] as const;
export const EMPLOYMENT_TYPES = ["full_time", "part_time", "contract", "freelance", "internship", "unknown"] as const;
export const SALARY_PERIODS = ["hour", "day", "week", "month", "year"] as const;
export const HOURS_KINDS = ["flexible", "fixed", "overlap", "not_stated"] as const;

/** How the stated hours fit the candidate's day, best first (set by the hard filters, used for sorting). */
export const HOURS_FITS = ["flexible", "not_stated", "unclear", "in_window", "out_of_window"] as const;
export type HoursFit = (typeof HOURS_FITS)[number];

/** A fixed vocabulary, so code can decide whether a region includes the candidate's country. */
export const REGIONS = [
  "worldwide",
  "americas",
  "north_america",
  "usa",
  "canada",
  "latam",
  "europe",
  "eu_eea",
  "uk",
  "emea",
  "middle_east",
  "africa",
  "asia",
  "apac",
  "oceania",
  "cis_caucasus",
] as const;
export type Region = (typeof REGIONS)[number];

export const WorkingHoursSchema = z
  .object({
    kind: z
      .enum(HOURS_KINDS)
      .describe(
        "flexible: the posting says hours are flexible, async or self-scheduled. fixed: it names set working hours or says to work the hours of a time zone. overlap: it asks for a number of overlapping hours with a time zone or team. not_stated: it says nothing about hours.",
      ),
    start: z
      .string()
      .nullable()
      .describe("Start of the stated working hours or overlap window, 24-hour HH:MM (9am → \"09:00\"). null if not stated."),
    end: z.string().nullable().describe("End of the stated hours or window, 24-hour HH:MM. null if not stated."),
    timeZone: z
      .string()
      .nullable()
      .describe(
        "The time zone the hours are given in, exactly as written: \"EST\", \"PT\", \"CET\", \"UTC+2\", \"US Eastern\", \"UK time\". null if not stated. Do not convert.",
      ),
    overlapHours: z.number().nullable().describe("Required overlap in hours, e.g. 4 for \"at least 4 hours of overlap\". null if not stated."),
  })
  .describe("Working hours as the posting states them.");
export type WorkingHours = z.infer<typeof WorkingHoursSchema>;

export const JobSchema = z.object({
  title: z.string().describe("The job title as written, without location or salary suffixes."),
  company: z.string().nullable().describe("The hiring company. null if the posting does not name it (a recruiter's client, for example)."),
  seniority: z
    .enum(SENIORITY)
    .describe("From the title and stated experience: junior (0–2 years, intern, graduate), mid, senior, lead (staff, principal, lead, head of). unknown if unclear."),
  remote: z
    .enum(REMOTE_TYPES)
    .describe("full: fully remote. hybrid: some office days. onsite: office only. unknown if the posting does not say."),
  locationRestrictions: z
    .string()
    .nullable()
    .describe("Where candidates must live or be allowed to work, in a few words as stated (\"US only\", \"EU or UK\", \"Anywhere\"). null if not stated."),
  allowedRegions: z
    .array(z.enum(REGIONS))
    .describe(
      "The regions in locationRestrictions, mapped to this list. worldwide for anywhere or global. Empty if no restriction is stated. Use only regions the posting names; do not infer them from the company's address.",
    ),
  allowedCountries: z
    .array(z.string())
    .describe("Countries named as allowed candidate locations, as ISO 3166-1 alpha-2 codes (US, DE, PL, AZ). Empty if none are named."),
  timezoneConstraint: z
    .string()
    .nullable()
    .describe("The time zone or working-hours requirement in a few words as stated (\"4h overlap with PST\", \"CET ± 2h\"). null if none."),
  workingHours: WorkingHoursSchema,
  candidateTimeZones: z
    .object({
      minUtcOffset: z.number().nullable().describe("Westernmost allowed UTC offset in hours, e.g. -5. null if not stated."),
      maxUtcOffset: z.number().nullable().describe("Easternmost allowed UTC offset in hours, e.g. 3. null if not stated."),
    })
    .describe("A stated range of time zones where candidates must be located (\"UTC-3 to UTC+3\", \"within CET ± 3 hours\"). Both null if none."),
  employmentType: z.enum(EMPLOYMENT_TYPES).describe("unknown if not stated."),
  salaryMin: z.number().nullable().describe("Lowest stated pay as a plain number (\"120k\" → 120000). null if no pay is stated. Never estimate."),
  salaryMax: z.number().nullable().describe("Highest stated pay as a plain number. Equal to salaryMin for a single figure. null if no pay is stated."),
  salaryCurrency: z.string().nullable().describe("ISO 4217 code of the stated pay (USD, EUR, GBP, PLN). null if no pay is stated."),
  salaryPeriod: z.enum(SALARY_PERIODS).nullable().describe("The period the stated pay is per. null if no pay is stated."),
  mustHaveSkills: z.array(z.string()).describe("Required technologies and skills, short names (\"React\", \"PostgreSQL\"). At most 15."),
  niceToHaveSkills: z.array(z.string()).describe("Skills listed as a plus or nice to have. At most 15."),
  aiRelated: z
    .boolean()
    .describe("true if the role builds or works with AI/ML/LLM features or products; false if AI is only mentioned in passing."),
  summary: z.string().describe("What the role is, in at most 2 plain sentences, under 300 characters."),
});
export type NormalizedJob = z.infer<typeof JobSchema>;
