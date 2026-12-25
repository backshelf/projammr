import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
} from "drizzle-orm/pg-core";
import { DAY_MS } from "../../lib/duration.js";
import { users } from "./auth.js";
import { collections } from "./collections.js";
import { notes } from "./notes.js";
import { tracks } from "./tracks.js";

/**
 * What was let go of when a row went to the trash because something else needs
 * the slot meanwhile: a running order closes up, a set can be given another
 * track, a track can be given other lyrics. Restoring puts back whatever is
 * still there to take it.
 */
export type TrashedLinks = {
  /** A track's places in running orders. */
  memberships?: { collectionId: number; trackNumber: number | null }[];
  /** A track's sessions, and whether each was its main one. */
  sessions?: { id: number; main: boolean }[];
  /**
   * A track's lyrics, which go back to their author's notebook, and the
   * version they went back at: words written there since are private.
   */
  lyrics?: { noteId: number; version: number };
  /** The track a note was the lyrics of. */
  trackId?: number;
};

/**
 * The tracks, collections and notes in the trash, one row each. The row being
 * here is the whole state: `db/live-views.ts` hides the item and everything
 * hanging off it from every query the app makes, and deleting the entry
 * brings them all back. An item deleted for good takes its entry with it.
 */
export const trash = pgTable(
  "trash",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    trashedAt: timestamp("trashed_at").notNull().defaultNow(),
    trashedBy: text("trashed_by").references(() => users.id, {
      onDelete: "set null",
    }),
    trackId: integer("track_id")
      .unique()
      .references(() => tracks.id, { onDelete: "cascade" }),
    collectionId: integer("collection_id")
      .unique()
      .references(() => collections.id, { onDelete: "cascade" }),
    noteId: integer("note_id")
      .unique()
      .references(() => notes.id, { onDelete: "cascade" }),
    links: jsonb("links").$type<TrashedLinks>().notNull().default({}),
  },
  (t) => [
    check(
      "trash_one_item",
      sql`num_nonnulls(${t.trackId}, ${t.collectionId}, ${t.noteId}) = 1`
    ),
    index("trash_trashed_at").on(t.trashedAt),
    index("trash_trashed_by").on(t.trashedBy),
  ]
);

/** How long something stays in the trash before the daily sweep deletes it for good. */
export const TRASH_DAYS = 30;

/** When something trashed at `trashedAt` is deleted for good. */
export const trashExpiry = (trashedAt: Date): Date =>
  new Date(trashedAt.getTime() + TRASH_DAYS * DAY_MS);
