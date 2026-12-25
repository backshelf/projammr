CREATE TABLE "retired_track_versions" (
	"track_id" integer PRIMARY KEY,
	"version" integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE "track_audios" ADD COLUMN "label" text;--> statement-breakpoint
ALTER TABLE "track_audios" ADD COLUMN "note" text;--> statement-breakpoint
ALTER TABLE "tracks" ADD COLUMN "tempo" numeric;--> statement-breakpoint
ALTER TABLE "tracks" ADD COLUMN "root_note" varchar(4);--> statement-breakpoint
ALTER TABLE "tracks" ADD COLUMN "scale" varchar(64);--> statement-breakpoint
ALTER TABLE "retired_track_versions" ADD CONSTRAINT "retired_track_versions_track_id_tracks_id_fkey" FOREIGN KEY ("track_id") REFERENCES "tracks"("id") ON DELETE CASCADE;