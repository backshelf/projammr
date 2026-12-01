CREATE INDEX "labels_name_trgm" ON "labels" USING gin ("name" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "branches_name_trgm" ON "branches" USING gin ("name" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "commits_message_trgm" ON "commits" USING gin ("message" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "repo_machines_local_path_trgm" ON "repo_machines" USING gin ("local_path" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "repos_name_trgm" ON "repos" USING gin ("name" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "session_samples_path_trgm" ON "session_samples" USING gin ("path" gin_trgm_ops);