ALTER TYPE "activity_action" ADD VALUE 'restored' BEFORE 'resolved';--> statement-breakpoint
CREATE TABLE "trash" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "trash_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"trashed_at" timestamp DEFAULT now() NOT NULL,
	"trashed_by" text,
	"track_id" integer UNIQUE,
	"collection_id" integer UNIQUE,
	"note_id" integer UNIQUE,
	"links" jsonb DEFAULT '{}' NOT NULL,
	CONSTRAINT "trash_one_item" CHECK (num_nonnulls("track_id", "collection_id", "note_id") = 1)
);
--> statement-breakpoint
CREATE INDEX "trash_trashed_at" ON "trash" ("trashed_at");--> statement-breakpoint
CREATE INDEX "trash_trashed_by" ON "trash" ("trashed_by");--> statement-breakpoint
ALTER TABLE "trash" ADD CONSTRAINT "trash_trashed_by_users_id_fkey" FOREIGN KEY ("trashed_by") REFERENCES "users"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "trash" ADD CONSTRAINT "trash_track_id_tracks_id_fkey" FOREIGN KEY ("track_id") REFERENCES "tracks"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "trash" ADD CONSTRAINT "trash_collection_id_collections_id_fkey" FOREIGN KEY ("collection_id") REFERENCES "collections"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "trash" ADD CONSTRAINT "trash_note_id_notes_id_fkey" FOREIGN KEY ("note_id") REFERENCES "notes"("id") ON DELETE CASCADE;