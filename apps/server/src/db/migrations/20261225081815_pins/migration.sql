CREATE TABLE "pins" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "pins_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"user_id" text NOT NULL,
	"track_id" integer,
	"collection_id" integer,
	CONSTRAINT "pins_one_target" CHECK (num_nonnulls("track_id", "collection_id") = 1)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "pins_user_track" ON "pins" ("user_id","track_id");--> statement-breakpoint
CREATE UNIQUE INDEX "pins_user_collection" ON "pins" ("user_id","collection_id");--> statement-breakpoint
CREATE INDEX "pins_track" ON "pins" ("track_id");--> statement-breakpoint
CREATE INDEX "pins_collection" ON "pins" ("collection_id");--> statement-breakpoint
ALTER TABLE "pins" ADD CONSTRAINT "pins_user_id_users_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "pins" ADD CONSTRAINT "pins_track_id_tracks_id_fkey" FOREIGN KEY ("track_id") REFERENCES "tracks"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "pins" ADD CONSTRAINT "pins_collection_id_collections_id_fkey" FOREIGN KEY ("collection_id") REFERENCES "collections"("id") ON DELETE CASCADE;