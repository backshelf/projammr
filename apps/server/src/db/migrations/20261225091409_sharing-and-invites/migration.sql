ALTER TABLE "comments" ADD COLUMN "sharelink_id" integer;--> statement-breakpoint
ALTER TABLE "invites" ADD COLUMN "declined_at" timestamp;--> statement-breakpoint
ALTER TABLE "sharelink_snapshot_track_audios" ADD COLUMN "artists" jsonb;--> statement-breakpoint
ALTER TABLE "sharelinks" ADD COLUMN "label" text;--> statement-breakpoint
ALTER TABLE "sharelinks" ADD COLUMN "created_by" text;--> statement-breakpoint
ALTER TABLE "sharelinks" ADD COLUMN "show_team_comments" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "sharelinks" ADD COLUMN "password_hash" text;--> statement-breakpoint
ALTER TABLE "sharelinks" ADD COLUMN "open_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "sharelinks" ADD COLUMN "last_opened_at" timestamp;--> statement-breakpoint
CREATE INDEX "comments_sharelink" ON "comments" ("sharelink_id");--> statement-breakpoint
ALTER TABLE "comments" ADD CONSTRAINT "comments_sharelink_id_sharelinks_id_fkey" FOREIGN KEY ("sharelink_id") REFERENCES "sharelinks"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "sharelinks" ADD CONSTRAINT "sharelinks_created_by_users_id_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL;