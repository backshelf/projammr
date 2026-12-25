import {
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
} from "drizzle-orm/pg-core";
import { users } from "./auth.js";
import { projects } from "./projects.js";

/**
 * How far one member has read one project's home. It is theirs alone: nobody
 * else's reading moves it, and nothing shows it to anyone else.
 */
export const projectVisits = pgTable(
  "project_visits",
  {
    userId: text("user_id")
      .references(() => users.id, { onDelete: "cascade" })
      .notNull(),
    projectId: integer("project_id")
      .references(() => projects.id, { onDelete: "cascade" })
      .notNull(),
    /**
     * Where the visit before the current one ended, which is what the home
     * counts as new from. Null during a member's first visit.
     */
    sinceAt: timestamp("since_at"),
    /** The newest read of the home the member has had in front of them. */
    seenAt: timestamp("seen_at").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.projectId] }),
    // The key leads with the user; a project's delete cascades from here.
    index("project_visits_project").on(t.projectId),
  ]
);
