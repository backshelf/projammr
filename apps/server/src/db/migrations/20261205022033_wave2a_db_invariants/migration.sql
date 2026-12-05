ALTER TABLE "jobs" ADD COLUMN "worker_id" text;--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "heartbeat_at" timestamp;--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "dedupe_key" text;--> statement-breakpoint
ALTER TABLE "assets" ALTER COLUMN "size" SET DATA TYPE bigint USING "size"::bigint;--> statement-breakpoint
ALTER TABLE "notes" ALTER COLUMN "author_id" DROP NOT NULL;--> statement-breakpoint
DROP INDEX "branch_session_name";--> statement-breakpoint
CREATE UNIQUE INDEX "branch_session_name" ON "branches" ("session_id",lower("name")) WHERE "deleted_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "jobs_active_dedupe_key" ON "jobs" ("dedupe_key") WHERE "dedupe_key" is not null and "status" in ('queued', 'running');--> statement-breakpoint
CREATE INDEX "track_audio_diffs_to_id" ON "track_audio_diffs" ("to_id");--> statement-breakpoint
ALTER TABLE "notes" DROP CONSTRAINT "notes_author_id_users_id_fkey", ADD CONSTRAINT "notes_author_id_users_id_fkey" FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE SET NULL;