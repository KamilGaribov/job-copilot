CREATE TYPE "public"."hours_fit" AS ENUM('flexible', 'not_stated', 'unclear', 'in_window', 'out_of_window');--> statement-breakpoint
ALTER TABLE "jobs" ALTER COLUMN "company" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "normalized" jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "normalize_warnings" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "normalized_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "filter_warnings" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "hours_fit" "hours_fit";--> statement-breakpoint
ALTER TABLE "profile" ADD COLUMN "positioning" jsonb;--> statement-breakpoint
CREATE INDEX "jobs_filter_idx" ON "jobs" USING btree ("hard_filter_passed","posted_at");