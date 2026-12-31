import {
  boolean,
  bytea,
  index,
  integer,
  pgTable,
  smallint,
  text,
  timestamp,
} from "drizzle-orm/pg-core";
import { createSelectSchema } from "drizzle-orm/zod";
import type { KeyScope } from "../../lib/notes-crypto.js";
import { users } from "./auth.js";
import { baseSchema } from "./base.js";
import { tracks } from "./tracks.js";

export const notes = pgTable(
  "notes",
  {
    ...baseSchema,
    authorId: text("author_id").references(() => users.id, {
      onDelete: "set null",
    }),

    trackId: integer("track_id")
      .references(() => tracks.id, { onDelete: "set null" })
      .unique(),

    lyricsMode: boolean("lyrics_mode").notNull().default(true),
    pinned: boolean("pinned").notNull().default(false),

    /**
     * Optimistic-concurrency counter, bumped on every content write. An
     * `updatedAt` precondition doesn't work here: `now()` carries microsecond
     * precision that a JSON round trip through the client can't preserve, so
     * an equality check on the timestamp would fail on every save.
     */
    version: integer("version").notNull().default(1),

    /** The scope the wrapped key is under, as `notes-crypto` derives it. */
    keyScope: text("key_scope").$type<KeyScope>().notNull(),
    keyVersion: smallint("key_version").notNull().default(1),
    wrappedKey: bytea("wrapped_key").notNull(),

    /** Sealed JSON of the block array. */
    body: bytea("body").notNull(),
    /** Who wrote the text in `body`, when, and on which track: what an earlier version says of it. */
    bodyWrittenBy: text("body_written_by").references(() => users.id, {
      onDelete: "set null",
    }),
    bodyWrittenAt: timestamp("body_written_at").notNull().defaultNow(),
    bodyTrackId: integer("body_track_id"),
    /** Sealed JSON `{ title, preview }` so the list never opens a body. */
    summary: bytea("summary").notNull(),
  },
  (t) => [index("notes_author_updated").on(t.authorId, t.updatedAt)]
);

export type Note = typeof notes.$inferSelect;

/**
 * Texts a note's body held before. `body` and `summary` are sealed under the
 * note's own data key and no other, so whatever re-wraps that key (a link, an
 * unlink, a key rotation) covers these without touching them.
 */
export const noteVersions = pgTable(
  "note_versions",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    noteId: integer("note_id")
      .notNull()
      .references(() => notes.id, { onDelete: "cascade" }),
    /** The note's `version` while it held this text. */
    version: integer("version").notNull(),
    body: bytea("body").notNull(),
    summary: bytea("summary").notNull(),
    lyricsMode: boolean("lyrics_mode").notNull(),
    writtenBy: text("written_by").references(() => users.id, {
      onDelete: "set null",
    }),
    writtenAt: timestamp("written_at").notNull(),
    /**
     * The track the note was linked to when this was written: only its author
     * reads it while the note is anywhere else. No foreign key, so the value
     * outlives the track.
     */
    trackId: integer("track_id"),
    keptAt: timestamp("kept_at").notNull().defaultNow(),
  },
  (t) => [index("note_versions_note").on(t.noteId, t.id)]
);

/**
 * The row shape as the wire is allowed to see it — no ciphertext or
 * key-scope metadata ever leaves the server through this schema.
 */
export const noteSchema = createSelectSchema(notes).omit({
  wrappedKey: true,
  body: true,
  summary: true,
  keyScope: true,
  keyVersion: true,
  bodyWrittenBy: true,
  bodyWrittenAt: true,
  bodyTrackId: true,
});
