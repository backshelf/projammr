CREATE TABLE "project_visits" (
	"user_id" text,
	"project_id" integer,
	"since_at" timestamp,
	"seen_at" timestamp NOT NULL,
	CONSTRAINT "project_visits_pkey" PRIMARY KEY("user_id","project_id")
);
--> statement-breakpoint
DROP INDEX "activity_project";--> statement-breakpoint
CREATE INDEX "activity_project" ON "activity" ("project_id","created_at","id");--> statement-breakpoint
CREATE INDEX "project_visits_project" ON "project_visits" ("project_id");--> statement-breakpoint
ALTER TABLE "project_visits" ADD CONSTRAINT "project_visits_user_id_users_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "project_visits" ADD CONSTRAINT "project_visits_project_id_projects_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE;