CREATE TABLE "drill_results" (
	"id" text PRIMARY KEY NOT NULL,
	"drill_id" text NOT NULL,
	"workspace_id" text NOT NULL,
	"repo_id" text NOT NULL,
	"fix_sha" text NOT NULL,
	"title" text NOT NULL,
	"fixed_on" text NOT NULL,
	"pr" integer,
	"files" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"outcome" text NOT NULL,
	"proven" boolean NOT NULL,
	"by" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"noticed" integer DEFAULT 0 NOT NULL,
	"reason" text,
	"state" text DEFAULT 'open' NOT NULL,
	"state_reason" text,
	"state_from" text,
	"state_by" text,
	"state_at" timestamp with time zone,
	"test_path" text
);
--> statement-breakpoint
CREATE TABLE "drills" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"repo_id" text NOT NULL,
	"head_sha" text NOT NULL,
	"dir" text DEFAULT '' NOT NULL,
	"framework" text NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"duration_ms" integer DEFAULT 0 NOT NULL,
	"facts" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "pr_checks" ADD COLUMN "past_fixes" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "drill_results" ADD CONSTRAINT "drill_results_drill_id_drills_id_fk" FOREIGN KEY ("drill_id") REFERENCES "public"."drills"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drill_results" ADD CONSTRAINT "drill_results_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drill_results" ADD CONSTRAINT "drill_results_repo_id_repositories_id_fk" FOREIGN KEY ("repo_id") REFERENCES "public"."repositories"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drill_results" ADD CONSTRAINT "drill_results_state_by_users_id_fk" FOREIGN KEY ("state_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drills" ADD CONSTRAINT "drills_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drills" ADD CONSTRAINT "drills_repo_id_repositories_id_fk" FOREIGN KEY ("repo_id") REFERENCES "public"."repositories"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "drill_results_drill_fix" ON "drill_results" USING btree ("drill_id","fix_sha");--> statement-breakpoint
CREATE INDEX "drill_results_repo_fix" ON "drill_results" USING btree ("repo_id","fix_sha");--> statement-breakpoint
CREATE INDEX "drill_results_workspace" ON "drill_results" USING btree ("workspace_id");--> statement-breakpoint
CREATE UNIQUE INDEX "drills_repo_head_started" ON "drills" USING btree ("repo_id","head_sha","started_at");--> statement-breakpoint
CREATE INDEX "drills_workspace_started" ON "drills" USING btree ("workspace_id","started_at");