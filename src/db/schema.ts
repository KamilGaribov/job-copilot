import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  real,
  serial,
  text,
  timestamp,
  uniqueIndex,
  vector,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { EMBEDDING_DIMENSIONS } from "@config/embeddings";
import { INGEST_SOURCES } from "@config/sources";
import { HOURS_FITS, type NormalizedJob } from "@/schemas/job";
import type { Positioning } from "@/schemas/profile";

// ---------------------------------------------------------------------------
// Enums
// ---------------------------------------------------------------------------

/** The ingest sources (config/sources.ts) plus jobs pasted by hand at /jobs/new. */
export const jobSourceEnum = pgEnum("job_source", [...INGEST_SOURCES, "manual"]);
export type JobSource = (typeof jobSourceEnum.enumValues)[number];

/** Where a job is in the pipeline. Filter results live in their own columns. */
export const jobStatusEnum = pgEnum("job_status", [
  "normalized",
  "filtered_out",
  "prefiltered_out",
  "scored",
  "error",
]);

export const seniorityEnum = pgEnum("seniority", ["junior", "mid", "senior", "lead", "unknown"]);
export const remoteEnum = pgEnum("remote_type", ["full", "hybrid", "onsite", "unknown"]);
export const salaryPeriodEnum = pgEnum("salary_period", ["hour", "day", "week", "month", "year"]);
export const verdictEnum = pgEnum("verdict", ["strong", "possible", "weak"]);
/** How a job's stated working hours fit the candidate's day (computed by the hard filters). */
export const hoursFitEnum = pgEnum("hours_fit", HOURS_FITS);

export const applicationStatusEnum = pgEnum("application_status", [
  "shortlisted",
  "applied",
  "interview",
  "rejected",
  "offer",
  "archived",
]);

export const llmPurposeEnum = pgEnum("llm_purpose", [
  "profile_extract",
  "job_normalize",
  "job_score",
  "cover_letter",
  "embedding",
]);

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () =>
  timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());
const embedding = () => vector("embedding", { dimensions: EMBEDDING_DIMENSIONS });

// ---------------------------------------------------------------------------
// Profile
// ---------------------------------------------------------------------------

/** Single-user app: exactly one profile row (id = 1), replaced on every CV upload. */
export const profile = pgTable(
  "profile",
  {
    id: integer("id").primaryKey().default(1),
    fileName: text("file_name"),
    rawText: text("raw_text").notNull(),
    /** Untouched ProfileSchema output from the extraction call: kept for audits and extraction evals. */
    extracted: jsonb("extracted"),
    /** Editable summary (years, titles, skills). Starts as a copy of the extracted values. */
    summary: jsonb("summary"),
    /** How the candidate wants to be presented: about me, target roles, goals. Written by the user, not extracted. */
    positioning: jsonb("positioning").$type<Positioning>(),
    extractModel: text("extract_model"),
    extractPromptVersion: text("extract_prompt_version"),
    updatedAt: updatedAt(),
  },
  (t) => [check("profile_singleton", sql`${t.id} = 1`)],
);

/**
 * One row per CV bullet/achievement. These are the "facts" the scorer matches
 * against and the only things a cover letter is allowed to cite.
 */
export const profileItems = pgTable(
  "profile_items",
  {
    id: serial("id").primaryKey(),
    profileId: integer("profile_id")
      .notNull()
      .references(() => profile.id, { onDelete: "cascade" }),
    text: text("text").notNull(),
    /** Role and company the item belongs to, e.g. "Senior Engineer at Acme (2022–2024)". */
    context: text("context"),
    skills: text("skills").array().notNull().default(sql`'{}'::text[]`),
    position: integer("position").notNull().default(0),
    embedding: embedding(),
    createdAt: createdAt(),
  },
  (t) => [
    index("profile_items_profile_idx").on(t.profileId),
    // HNSW with cosine ops: approximate nearest-neighbour search on embeddings.
    index("profile_items_embedding_idx").using("hnsw", t.embedding.op("vector_cosine_ops")),
  ],
);

// ---------------------------------------------------------------------------
// Jobs
// ---------------------------------------------------------------------------

/** Untouched payload from a source, kept so normalization can be re-run with a new prompt. */
export const jobsRaw = pgTable(
  "jobs_raw",
  {
    id: serial("id").primaryKey(),
    source: jobSourceEnum("source").notNull(),
    externalId: text("external_id").notNull(),
    /** Link to the posting at its source (also the attribution link for Remotive and HN). */
    url: text("url"),
    /** URL without tracking params, trailing slash, etc. First dedupe key. */
    canonicalUrl: text("canonical_url"),
    /** sha256 of normalized title + company + location + description. Second dedupe key. */
    contentHash: text("content_hash").notNull(),

    // --- Common fields parsed from the source item (before any LLM) ---
    title: text("title"),
    company: text("company"),
    location: text("location"),
    /** Plain text: source HTML is converted once at ingest and never rendered. */
    description: text("description").notNull(),
    /** Labelled facts the source states outside the description (workplace type, pay, ...). */
    sourceFields: jsonb("source_fields").$type<Record<string, string>>().notNull().default({}),
    postedAt: timestamp("posted_at", { withTimezone: true }),

    /** The untouched item from the source API. */
    payload: jsonb("payload").notNull(),
    /** First time this posting was fetched. */
    fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
    /** Last ingest run that still saw it. A posting that stops appearing has likely closed. */
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
    /** Last time the content hash changed. Normalization reruns when this is newer than the job row. */
    contentUpdatedAt: timestamp("content_updated_at", { withTimezone: true }).notNull().defaultNow(),
    /** Set when another row already holds the same posting. Duplicates are kept but never processed. */
    duplicateOfId: integer("duplicate_of_id").references((): AnyPgColumn => jobsRaw.id, { onDelete: "set null" }),
  },
  (t) => [
    uniqueIndex("jobs_raw_source_external_idx").on(t.source, t.externalId),
    index("jobs_raw_canonical_url_idx").on(t.canonicalUrl),
    index("jobs_raw_content_hash_idx").on(t.contentHash),
  ],
);

export const jobs = pgTable(
  "jobs",
  {
    id: serial("id").primaryKey(),
    rawId: integer("raw_id")
      .notNull()
      .references(() => jobsRaw.id, { onDelete: "cascade" }),
    source: jobSourceEnum("source").notNull(),
    url: text("url"),
    postedAt: timestamp("posted_at", { withTimezone: true }),

    // --- JobSchema fields (LLM normalization output) ---
    title: text("title").notNull(),
    /** null when the posting does not name the company (some feeds and recruiter posts). */
    company: text("company"),
    seniority: seniorityEnum("seniority").notNull().default("unknown"),
    remote: remoteEnum("remote").notNull().default("unknown"),
    locationRestrictions: text("location_restrictions"),
    timezoneConstraint: text("timezone_constraint"),
    employmentType: text("employment_type"),
    salaryMin: doublePrecision("salary_min"),
    salaryMax: doublePrecision("salary_max"),
    salaryCurrency: text("salary_currency"),
    salaryPeriod: salaryPeriodEnum("salary_period"),
    mustHaveSkills: text("must_have_skills").array().notNull().default(sql`'{}'::text[]`),
    niceToHaveSkills: text("nice_to_have_skills").array().notNull().default(sql`'{}'::text[]`),
    aiRelated: boolean("ai_related").notNull().default(false),
    summary: text("summary"),
    description: text("description").notNull(),
    normalizeModel: text("normalize_model"),
    normalizePromptVersion: text("normalize_prompt_version"),
    /** The cleaned JobSchema output. Filters re-run from it without another LLM call. */
    normalized: jsonb("normalized").$type<NormalizedJob>().notNull(),
    /** Corrections code made to the model's output (e.g. a salary the posting does not state). */
    normalizeWarnings: text("normalize_warnings").array().notNull().default(sql`'{}'::text[]`),
    /** When the posting was last normalized. Older than jobs_raw.content_updated_at means it changed since. */
    normalizedAt: timestamp("normalized_at", { withTimezone: true }).notNull().defaultNow(),

    // --- Derived in code ---
    /** Stated pay converted to USD/hour (null when not stated). Used by filters and sorting. */
    salaryUsdHourlyMin: doublePrecision("salary_usd_hourly_min"),
    salaryUsdHourlyMax: doublePrecision("salary_usd_hourly_max"),
    hardFilterPassed: boolean("hard_filter_passed"),
    hardFilterReasons: text("hard_filter_reasons").array().notNull().default(sql`'{}'::text[]`),
    /** Passed, but worth a look (an ambiguous region, hours without a time zone). */
    filterWarnings: text("filter_warnings").array().notNull().default(sql`'{}'::text[]`),
    hoursFit: hoursFitEnum("hours_fit"),
    embedding: embedding(),
    /** Cosine similarity to the profile: best single CV item, and the mean over all items. */
    similarityMax: real("similarity_max"),
    similarityMean: real("similarity_mean"),

    // --- Latest score, copied from the scores table for listing and sorting ---
    score: integer("score"),
    verdict: verdictEnum("verdict"),
    scoredAt: timestamp("scored_at", { withTimezone: true }),

    /** When the user first opened the posting link from the app. For this user, opening means applying. */
    openedAt: timestamp("opened_at", { withTimezone: true }),

    status: jobStatusEnum("status").notNull().default("normalized"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("jobs_raw_id_idx").on(t.rawId),
    index("jobs_score_idx").on(t.score),
    index("jobs_status_idx").on(t.status),
    index("jobs_source_idx").on(t.source),
    index("jobs_filter_idx").on(t.hardFilterPassed, t.postedAt),
    index("jobs_embedding_idx").using("hnsw", t.embedding.op("vector_cosine_ops")),
  ],
);

// ---------------------------------------------------------------------------
// LLM output and tracking
// ---------------------------------------------------------------------------

export const llmCalls = pgTable(
  "llm_calls",
  {
    id: serial("id").primaryKey(),
    purpose: llmPurposeEnum("purpose").notNull(),
    provider: text("provider").notNull(),
    /** The model that actually served the call (can differ from the requested one after a fallback). */
    model: text("model").notNull(),
    requestedModel: text("requested_model"),
    promptVersion: text("prompt_version"),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    cacheReadTokens: integer("cache_read_tokens").notNull().default(0),
    cacheWriteTokens: integer("cache_write_tokens").notNull().default(0),
    costUsd: numeric("cost_usd", { precision: 12, scale: 6, mode: "number" }).notNull().default(0),
    latencyMs: integer("latency_ms").notNull(),
    success: boolean("success").notNull(),
    stopReason: text("stop_reason"),
    /** Error class and message only; never prompt content. */
    error: text("error"),
    /** Groups calls from one run, e.g. "eval:score:2026-11-26T10:00:00Z", to cost a whole eval. */
    runTag: text("run_tag"),
    jobId: integer("job_id").references(() => jobs.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [
    index("llm_calls_created_idx").on(t.createdAt),
    index("llm_calls_purpose_idx").on(t.purpose),
    index("llm_calls_model_idx").on(t.model),
    index("llm_calls_run_tag_idx").on(t.runTag),
  ],
);

export const scores = pgTable(
  "scores",
  {
    id: serial("id").primaryKey(),
    jobId: integer("job_id")
      .notNull()
      .references(() => jobs.id, { onDelete: "cascade" }),
    model: text("model").notNull(),
    promptVersion: text("prompt_version").notNull(),
    /** Sum of the rubric dimension scores, computed in code (not taken from the model). */
    score: integer("score").notNull(),
    verdict: verdictEnum("verdict").notNull(),
    /** Level and points per rubric dimension (see config/scoring.ts). Levels are kept so weights can change without new LLM calls. */
    dimensionScores: jsonb("dimension_scores").notNull(),
    /** [{ dimension, text }] */
    reasons: jsonb("reasons").notNull(),
    /** Requirements the candidate cannot meet that the hard filters missed; they cap the score. */
    dealbreakers: text("dealbreakers").array().notNull().default(sql`'{}'::text[]`),
    gaps: text("gaps").array().notNull().default(sql`'{}'::text[]`),
    questionsToAsk: text("questions_to_ask").array().notNull().default(sql`'{}'::text[]`),
    llmCallId: integer("llm_call_id").references(() => llmCalls.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [
    index("scores_job_idx").on(t.jobId),
    index("scores_created_idx").on(t.createdAt),
    check("scores_range", sql`${t.score} between 0 and 100`),
  ],
);

export const applications = pgTable(
  "applications",
  {
    id: serial("id").primaryKey(),
    jobId: integer("job_id")
      .notNull()
      .references(() => jobs.id, { onDelete: "cascade" }),
    status: applicationStatusEnum("status").notNull().default("shortlisted"),
    appliedAt: timestamp("applied_at", { withTimezone: true }),
    followUpAt: date("follow_up_at"),
    notes: text("notes"),
    /** Structured letter: paragraphs with cited profile_item ids, plus verification result. */
    coverLetter: jsonb("cover_letter"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("applications_job_idx").on(t.jobId),
    index("applications_status_idx").on(t.status),
    index("applications_follow_up_idx").on(t.followUpAt),
  ],
);
