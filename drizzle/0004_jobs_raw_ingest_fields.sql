ALTER TABLE "jobs_raw" ADD COLUMN "title" text;--> statement-breakpoint
ALTER TABLE "jobs_raw" ADD COLUMN "company" text;--> statement-breakpoint
ALTER TABLE "jobs_raw" ADD COLUMN "location" text;--> statement-breakpoint
ALTER TABLE "jobs_raw" ADD COLUMN "description" text NOT NULL;--> statement-breakpoint
ALTER TABLE "jobs_raw" ADD COLUMN "source_fields" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "jobs_raw" ADD COLUMN "posted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "jobs_raw" ADD COLUMN "last_seen_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "jobs_raw" ADD COLUMN "content_updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "jobs_raw" ADD COLUMN "duplicate_of_id" integer;--> statement-breakpoint
ALTER TABLE "jobs_raw" ADD CONSTRAINT "jobs_raw_duplicate_of_id_jobs_raw_id_fk" FOREIGN KEY ("duplicate_of_id") REFERENCES "public"."jobs_raw"("id") ON DELETE set null ON UPDATE no action;