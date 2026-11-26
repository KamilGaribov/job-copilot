CREATE TYPE "public"."application_status" AS ENUM('shortlisted', 'applied', 'interview', 'rejected', 'offer', 'archived');--> statement-breakpoint
CREATE TYPE "public"."job_source" AS ENUM('greenhouse', 'lever', 'ashby', 'remotive', 'hn', 'manual');--> statement-breakpoint
CREATE TYPE "public"."job_status" AS ENUM('normalized', 'filtered_out', 'prefiltered_out', 'scored', 'error');--> statement-breakpoint
CREATE TYPE "public"."llm_purpose" AS ENUM('profile_extract', 'job_normalize', 'job_score', 'cover_letter', 'embedding');--> statement-breakpoint
CREATE TYPE "public"."remote_type" AS ENUM('full', 'hybrid', 'onsite', 'unknown');--> statement-breakpoint
CREATE TYPE "public"."salary_period" AS ENUM('hour', 'day', 'week', 'month', 'year');--> statement-breakpoint
CREATE TYPE "public"."seniority" AS ENUM('junior', 'mid', 'senior', 'lead', 'unknown');--> statement-breakpoint
CREATE TYPE "public"."verdict" AS ENUM('strong', 'possible', 'weak');--> statement-breakpoint
CREATE TABLE "applications" (
	"id" serial PRIMARY KEY NOT NULL,
	"job_id" integer NOT NULL,
	"status" "application_status" DEFAULT 'shortlisted' NOT NULL,
	"applied_at" timestamp with time zone,
	"follow_up_at" date,
	"notes" text,
	"cover_letter" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "jobs" (
	"id" serial PRIMARY KEY NOT NULL,
	"raw_id" integer NOT NULL,
	"source" "job_source" NOT NULL,
	"url" text,
	"posted_at" timestamp with time zone,
	"title" text NOT NULL,
	"company" text NOT NULL,
	"seniority" "seniority" DEFAULT 'unknown' NOT NULL,
	"remote" "remote_type" DEFAULT 'unknown' NOT NULL,
	"location_restrictions" text,
	"timezone_constraint" text,
	"employment_type" text,
	"salary_min" double precision,
	"salary_max" double precision,
	"salary_currency" text,
	"salary_period" "salary_period",
	"must_have_skills" text[] DEFAULT '{}'::text[] NOT NULL,
	"nice_to_have_skills" text[] DEFAULT '{}'::text[] NOT NULL,
	"ai_related" boolean DEFAULT false NOT NULL,
	"summary" text,
	"description" text NOT NULL,
	"normalize_model" text,
	"normalize_prompt_version" text,
	"salary_usd_hourly_min" double precision,
	"salary_usd_hourly_max" double precision,
	"hard_filter_passed" boolean,
	"hard_filter_reasons" text[] DEFAULT '{}'::text[] NOT NULL,
	"embedding" vector(1536),
	"similarity_max" real,
	"similarity_mean" real,
	"status" "job_status" DEFAULT 'normalized' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "jobs_raw" (
	"id" serial PRIMARY KEY NOT NULL,
	"source" "job_source" NOT NULL,
	"external_id" text NOT NULL,
	"url" text,
	"canonical_url" text,
	"content_hash" text NOT NULL,
	"payload" jsonb NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "llm_calls" (
	"id" serial PRIMARY KEY NOT NULL,
	"purpose" "llm_purpose" NOT NULL,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"requested_model" text,
	"prompt_version" text,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL,
	"cache_read_tokens" integer DEFAULT 0 NOT NULL,
	"cache_write_tokens" integer DEFAULT 0 NOT NULL,
	"cost_usd" numeric(12, 6) DEFAULT 0 NOT NULL,
	"latency_ms" integer NOT NULL,
	"success" boolean NOT NULL,
	"stop_reason" text,
	"error" text,
	"run_tag" text,
	"job_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "profile" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"file_name" text,
	"raw_text" text NOT NULL,
	"extracted" jsonb,
	"extract_model" text,
	"extract_prompt_version" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "profile_singleton" CHECK ("profile"."id" = 1)
);
--> statement-breakpoint
CREATE TABLE "profile_items" (
	"id" serial PRIMARY KEY NOT NULL,
	"profile_id" integer NOT NULL,
	"text" text NOT NULL,
	"skills" text[] DEFAULT '{}'::text[] NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"embedding" vector(1536),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "scores" (
	"id" serial PRIMARY KEY NOT NULL,
	"job_id" integer NOT NULL,
	"model" text NOT NULL,
	"prompt_version" text NOT NULL,
	"score" integer NOT NULL,
	"verdict" "verdict" NOT NULL,
	"dimension_scores" jsonb NOT NULL,
	"reasons" jsonb NOT NULL,
	"gaps" text[] DEFAULT '{}'::text[] NOT NULL,
	"questions_to_ask" text[] DEFAULT '{}'::text[] NOT NULL,
	"llm_call_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "scores_range" CHECK ("scores"."score" between 0 and 100)
);
--> statement-breakpoint
ALTER TABLE "applications" ADD CONSTRAINT "applications_job_id_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."jobs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_raw_id_jobs_raw_id_fk" FOREIGN KEY ("raw_id") REFERENCES "public"."jobs_raw"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "llm_calls" ADD CONSTRAINT "llm_calls_job_id_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."jobs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "profile_items" ADD CONSTRAINT "profile_items_profile_id_profile_id_fk" FOREIGN KEY ("profile_id") REFERENCES "public"."profile"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scores" ADD CONSTRAINT "scores_job_id_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."jobs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scores" ADD CONSTRAINT "scores_llm_call_id_llm_calls_id_fk" FOREIGN KEY ("llm_call_id") REFERENCES "public"."llm_calls"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "applications_job_idx" ON "applications" USING btree ("job_id");--> statement-breakpoint
CREATE INDEX "applications_status_idx" ON "applications" USING btree ("status");--> statement-breakpoint
CREATE INDEX "applications_follow_up_idx" ON "applications" USING btree ("follow_up_at");--> statement-breakpoint
CREATE UNIQUE INDEX "jobs_raw_id_idx" ON "jobs" USING btree ("raw_id");--> statement-breakpoint
CREATE INDEX "jobs_status_idx" ON "jobs" USING btree ("status");--> statement-breakpoint
CREATE INDEX "jobs_source_idx" ON "jobs" USING btree ("source");--> statement-breakpoint
CREATE INDEX "jobs_embedding_idx" ON "jobs" USING hnsw ("embedding" vector_cosine_ops);--> statement-breakpoint
CREATE UNIQUE INDEX "jobs_raw_source_external_idx" ON "jobs_raw" USING btree ("source","external_id");--> statement-breakpoint
CREATE INDEX "jobs_raw_canonical_url_idx" ON "jobs_raw" USING btree ("canonical_url");--> statement-breakpoint
CREATE INDEX "jobs_raw_content_hash_idx" ON "jobs_raw" USING btree ("content_hash");--> statement-breakpoint
CREATE INDEX "llm_calls_created_idx" ON "llm_calls" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "llm_calls_purpose_idx" ON "llm_calls" USING btree ("purpose");--> statement-breakpoint
CREATE INDEX "llm_calls_model_idx" ON "llm_calls" USING btree ("model");--> statement-breakpoint
CREATE INDEX "llm_calls_run_tag_idx" ON "llm_calls" USING btree ("run_tag");--> statement-breakpoint
CREATE INDEX "profile_items_profile_idx" ON "profile_items" USING btree ("profile_id");--> statement-breakpoint
CREATE INDEX "profile_items_embedding_idx" ON "profile_items" USING hnsw ("embedding" vector_cosine_ops);--> statement-breakpoint
CREATE INDEX "scores_job_idx" ON "scores" USING btree ("job_id");--> statement-breakpoint
CREATE INDEX "scores_created_idx" ON "scores" USING btree ("created_at");