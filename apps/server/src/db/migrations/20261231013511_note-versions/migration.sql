CREATE TABLE "note_versions" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "note_versions_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"note_id" integer NOT NULL,
	"version" integer NOT NULL,
	"body" bytea NOT NULL,
	"summary" bytea NOT NULL,
	"lyrics_mode" boolean NOT NULL,
	"written_by" text,
	"written_at" timestamp NOT NULL,
	"track_id" integer,
	"kept_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "notes" ADD COLUMN "body_written_by" text;--> statement-breakpoint
ALTER TABLE "notes" ADD COLUMN "body_written_at" timestamp DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "notes" ADD COLUMN "body_track_id" integer;--> statement-breakpoint
CREATE INDEX "note_versions_note" ON "note_versions" ("note_id","id");--> statement-breakpoint
ALTER TABLE "note_versions" ADD CONSTRAINT "note_versions_note_id_notes_id_fkey" FOREIGN KEY ("note_id") REFERENCES "notes"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "note_versions" ADD CONSTRAINT "note_versions_written_by_users_id_fkey" FOREIGN KEY ("written_by") REFERENCES "users"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "notes" ADD CONSTRAINT "notes_body_written_by_users_id_fkey" FOREIGN KEY ("body_written_by") REFERENCES "users"("id") ON DELETE SET NULL;