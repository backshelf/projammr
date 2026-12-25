CREATE TABLE "comment_mentions" (
	"comment_id" integer,
	"user_id" text,
	CONSTRAINT "comment_mentions_pkey" PRIMARY KEY("comment_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "comment_reads" (
	"user_id" text,
	"comment_id" integer,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "comment_reads_pkey" PRIMARY KEY("user_id","comment_id")
);
--> statement-breakpoint
ALTER TABLE "comments" ADD COLUMN "from_guest" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "comments" ADD COLUMN "sharelink_id" integer;--> statement-breakpoint
ALTER TABLE "members" ADD COLUMN "feedback_since" timestamp DEFAULT now() NOT NULL;--> statement-breakpoint
CREATE INDEX "comment_mentions_user" ON "comment_mentions" ("user_id");--> statement-breakpoint
CREATE INDEX "comment_reads_comment" ON "comment_reads" ("comment_id");--> statement-breakpoint
CREATE INDEX "comments_sharelink" ON "comments" ("sharelink_id");--> statement-breakpoint
ALTER TABLE "comment_mentions" ADD CONSTRAINT "comment_mentions_comment_id_comments_id_fkey" FOREIGN KEY ("comment_id") REFERENCES "comments"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "comment_mentions" ADD CONSTRAINT "comment_mentions_user_id_users_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "comment_reads" ADD CONSTRAINT "comment_reads_user_id_users_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "comment_reads" ADD CONSTRAINT "comment_reads_comment_id_comments_id_fkey" FOREIGN KEY ("comment_id") REFERENCES "comments"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "comments" ADD CONSTRAINT "comments_sharelink_id_sharelinks_id_fkey" FOREIGN KEY ("sharelink_id") REFERENCES "sharelinks"("id") ON DELETE SET NULL;