DROP INDEX "sharelinks_token";--> statement-breakpoint
DROP INDEX "collection_attachments_collection";--> statement-breakpoint
DROP INDEX "project_attachments_project";--> statement-breakpoint
DROP INDEX "oauth_client_resources_client_id_idx";--> statement-breakpoint
CREATE INDEX "activity_created_id" ON "activity" ("created_at","id");--> statement-breakpoint
CREATE INDEX "activity_user" ON "activity" ("user_id");--> statement-breakpoint
CREATE INDEX "track_attachments_asset" ON "track_attachments" ("asset_id");--> statement-breakpoint
CREATE INDEX "jobs_kind_subject_status" ON "jobs" ("kind","subject_id","status");--> statement-breakpoint
CREATE INDEX "jobs_kind_status" ON "jobs" ("kind","status");--> statement-breakpoint
CREATE INDEX "jobs_finished_at_all" ON "jobs" ("finished_at");--> statement-breakpoint
CREATE INDEX "repo_objects_pushed_by" ON "repo_objects" ("pushed_by");--> statement-breakpoint
CREATE INDEX "save_stored_file_updated" ON "saves" ("file_updated_at") WHERE "content_state" = 'stored';--> statement-breakpoint
CREATE INDEX "sessions_current_branch" ON "sessions" ("current_branch_id");--> statement-breakpoint
CREATE INDEX "sessions_unassigned" ON "sessions" ("project_id") WHERE "track_id" is null and "inbox_dismissed_at" is null;--> statement-breakpoint
CREATE INDEX "sharelinks_entity" ON "sharelinks" ("entity_type","entity_id");--> statement-breakpoint
CREATE INDEX "track_audios_track_created" ON "track_audios" ("track_id","created_at");--> statement-breakpoint
CREATE INDEX "track_audios_bounced_from" ON "track_audios" ("bounced_from_save_id");--> statement-breakpoint
CREATE INDEX "track_audios_duplicate_of" ON "track_audios" ("duplicate_of_id");--> statement-breakpoint
CREATE INDEX "tracks_project_live_updated" ON "tracks" ("project_id","updated_at") WHERE "archived_at" is null;