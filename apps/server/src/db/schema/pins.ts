import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  pgTable,
  text,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { z } from "zod";
import { users } from "./auth.js";
import { baseSchema } from "./base.js";
import { collections } from "./collections.js";
import { tracks } from "./tracks.js";

/**
 * A track or a collection one member keeps at hand: listed first in their
 * sidebar and palette, and nobody else's. It names no project, so a pinned
 * track that moves to another project is pinned there, and shows only to a
 * member of the project it is in.
 */
export const pins = pgTable(
  "pins",
  {
    ...baseSchema,
    userId: text("user_id")
      .references(() => users.id, { onDelete: "cascade" })
      .notNull(),
    trackId: integer("track_id").references(() => tracks.id, {
      onDelete: "cascade",
    }),
    collectionId: integer("collection_id").references(() => collections.id, {
      onDelete: "cascade",
    }),
  },
  (t) => [
    check(
      "pins_one_target",
      sql`num_nonnulls(${t.trackId}, ${t.collectionId}) = 1`
    ),
    uniqueIndex("pins_user_track").on(t.userId, t.trackId),
    uniqueIndex("pins_user_collection").on(t.userId, t.collectionId),
    // The unique indexes lead with the user; a delete cascades from here.
    index("pins_track").on(t.trackId),
    index("pins_collection").on(t.collectionId),
  ]
);

export const pinKindSchema = z.enum(["track", "collection"]);
export type PinKind = z.infer<typeof pinKindSchema>;

/** What is pinned. Its title and artwork are in the project's own lists. */
export const pinSchema = z.object({
  kind: pinKindSchema,
  id: z.number().int(),
});
export type Pin = z.infer<typeof pinSchema>;
