ALTER TABLE "pr_checks" ADD COLUMN "files_truncated" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "time_travel_runs" ADD COLUMN "parent_sha" text;--> statement-breakpoint
ALTER TABLE "time_travel_runs" ADD COLUMN "fix_sha" text;