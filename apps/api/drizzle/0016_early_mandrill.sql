ALTER TABLE "projects" ADD COLUMN "github_source" varchar(255);--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_github_source_unique" UNIQUE("github_source");