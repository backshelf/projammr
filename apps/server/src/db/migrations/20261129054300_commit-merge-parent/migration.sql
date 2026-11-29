ALTER TABLE "commits" ADD COLUMN "merge_parent_id" integer;--> statement-breakpoint
CREATE INDEX "commit_merge_parent" ON "commits" ("merge_parent_id");--> statement-breakpoint
ALTER TABLE "commits" ADD CONSTRAINT "commits_merge_parent_id_commits_id_fkey" FOREIGN KEY ("merge_parent_id") REFERENCES "commits"("id") ON DELETE SET NULL;