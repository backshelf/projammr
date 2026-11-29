ALTER TABLE "branches" DROP CONSTRAINT "branch_session_name";--> statement-breakpoint
ALTER TABLE "branches" ADD COLUMN "deleted_at" timestamp;--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "missing_at" timestamp;--> statement-breakpoint
CREATE UNIQUE INDEX "branch_session_name" ON "branches" ("session_id","name") WHERE "deleted_at" is null;