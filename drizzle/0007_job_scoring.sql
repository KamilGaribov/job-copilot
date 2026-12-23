ALTER TABLE "jobs" ADD COLUMN "score" integer;--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "verdict" "verdict";--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "scored_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "opened_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "scores" ADD COLUMN "dealbreakers" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
CREATE INDEX "jobs_score_idx" ON "jobs" USING btree ("score");