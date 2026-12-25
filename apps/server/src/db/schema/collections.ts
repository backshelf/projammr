import { sql } from "drizzle-orm";
import {
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  varchar,
} from "drizzle-orm/pg-core";
import {
  createInsertSchema,
  createSelectSchema,
  createUpdateSchema,
} from "drizzle-orm/zod";
import { z } from "zod";
import { positiveInt4 } from "../../lib/http.js";
import {
  type BlockDocument,
  baseSchema,
  baseSchemaIgnores,
  blockDocumentSchema,
  imageIgnores,
  releaseDateSchema,
  scopeIgnores,
} from "./base.js";
import { priorityLevels } from "./priority-levels.js";
import { projects } from "./projects.js";
import { statuses } from "./statuses.js";
import { tracks } from "./tracks.js";

export const collections = pgTable(
  "collections",
  {
    ...baseSchema,
    title: text("title").notNull(),

    notes: jsonb("notes").$type<BlockDocument>(),
    notesText: text("notes_text").generatedAlwaysAs(
      sql`regexp_replace(jsonb_path_query_array(notes,'strict $.**.text')::text, '^\\[|\\]$|"', '', 'g')`
    ),

    /** A level of the project's own priority scale; see `tracks.priorityId`. */
    priorityId: integer("priority_id")
      .references(() => priorityLevels.id, { onDelete: "restrict" })
      .notNull(),
    projectId: integer("project_id")
      .references(() => projects.id, { onDelete: "cascade" })
      .notNull(),
    image: text("image"),
    statusId: integer("status_id")
      .default(1)
      .references(() => statuses.id, { onDelete: "set default" }),

    releaseDate: date("release_date"),

    upc: varchar("upc", { length: 26 }),

    /**
     * When the collection was archived; null while it is live. An archived
     * collection leaves the lists and keeps everything else, and its tracks
     * stay as they were.
     */
    archivedAt: timestamp("archived_at"),
  },
  (t) => [
    index("collections_title_trgm").using("gin", t.title.op("gin_trgm_ops")),
    index("collections_upc_trgm").using("gin", t.upc.op("gin_trgm_ops")),
    index("collections_notes_text_trgm").using(
      "gin",
      t.notesText.op("gin_trgm_ops")
    ),
    index("collections_project_updated").on(t.projectId, t.updatedAt),
    index("collections_status").on(t.statusId),
    index("collections_priority").on(t.priorityId),
  ]
);

export type Collection = typeof collections.$inferSelect;
export type NewCollection = typeof collections.$inferInsert;

/** Columns only the archive routes write, so neither create nor edit can set them. */
const collectionArchiveIgnores = { archivedAt: true } as const;

export const collectionSchema = createSelectSchema(collections)
  .omit({ notes: true })
  .extend({ notes: blockDocumentSchema.nullable() });
export const newCollectionSchema = createInsertSchema(collections)
  .omit({
    ...baseSchemaIgnores,
    ...imageIgnores,
    ...collectionArchiveIgnores,
    notes: true,
  })
  .extend({
    title: z.string().trim().min(1),
    notes: blockDocumentSchema.nullish(),
    releaseDate: releaseDateSchema.nullable().optional(),
    // Omitted, the project's default level applies.
    priorityId: z.number().int().optional(),
  });
export const editCollectionSchema = createUpdateSchema(collections)
  .omit({
    ...baseSchemaIgnores,
    ...scopeIgnores,
    ...imageIgnores,
    ...collectionArchiveIgnores,
    notes: true,
  })
  .extend({
    title: z.string().trim().min(1).optional(),
    notes: blockDocumentSchema.nullish(),
    releaseDate: releaseDateSchema.nullable().optional(),
  });

export const collectionTracks = pgTable(
  "collection_tracks",
  {
    collectionId: integer("collection_id")
      .references(() => collections.id, { onDelete: "cascade" })
      .notNull(),
    trackId: integer("track_id")
      .references(() => tracks.id, { onDelete: "cascade" })
      .notNull(),
    trackNumber: integer("track_number"),
  },
  (t) => [
    primaryKey({ columns: [t.collectionId, t.trackId] }),
    unique("dedupe_track_numbers").on(t.collectionId, t.trackNumber),
    // The primary key leads with `collection_id`, so it cannot serve the
    // lookups that start from a track: its collections, and the artwork chain.
    index("collection_tracks_track").on(t.trackId),
  ]
);

export const collectionTrackSchema = createSelectSchema(collectionTracks);
export const newCollectionTrackSchema = createInsertSchema(
  collectionTracks
).extend({
  collectionId: positiveInt4,
  trackId: positiveInt4,
  trackNumber: positiveInt4.nullable().optional(),
});
