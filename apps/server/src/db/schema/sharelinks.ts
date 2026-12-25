import {
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  boolean,
  index,
  unique,
} from "drizzle-orm/pg-core";
import { SHARE_KINDS } from "@workspace/settings/groups/project-sharing";
import { sql } from "drizzle-orm";
import { createSelectSchema } from "drizzle-orm/zod";
import { users } from "./auth.js";
import { baseSchema, baseTimestamps } from "./base.js";
import { trackAudios } from "./tracks.js";

export const SHARELINK_ENTITIES = ["collection", "track"] as const;
export const SHARELINK_TYPES = SHARE_KINDS;
/** @public drizzle-kit reads the enums this directory exports. */
export const sharelinkEntityEnum = pgEnum(
  "sharelink_entity",
  SHARELINK_ENTITIES
);

/** @public drizzle-kit reads the enums this directory exports. */
export const sharelinkTypeEnum = pgEnum("sharelink_type", SHARELINK_TYPES);

export const sharelinks = pgTable(
  "sharelinks",
  {
    ...baseSchema,
    token: text("token").unique().notNull(),
    // Postgres' own `infinity` sentinel round-trips through node-postgres as
    // a nonsense finite date rather than a real Date, so "no expiry" is a
    // concrete far-future timestamp instead — the "set to max" the product
    // spec calls for, without relying on infinity support the driver doesn't
    // have.
    expiresAt: timestamp("expires_at")
      .notNull()
      .default(sql`'9999-12-31 23:59:59+00'`),
    entityType: sharelinkEntityEnum("entity_type").notNull(),
    entityId: integer("entity_id").notNull(),
    /** The note a guest reads on the share page. */
    description: text("description"),
    /** The team's own name for the link ("Sent to Mia"). Never sent to a guest. */
    label: text("label"),
    createdBy: text("created_by").references(() => users.id, {
      onDelete: "set null",
    }),
    /** Whether a guest sees only their own threads rather than every guest's on this link. */
    isCommentsPrivate: boolean("is_comments_private").notNull().default(false),
    /** Whether guests see the comments that were not written through a share link. */
    showTeamComments: boolean("show_team_comments").notNull().default(false),
    isDownloadsEnabled: boolean("is_downloads_enabled")
      .notNull()
      .default(false),
    shareType: sharelinkTypeEnum("share_type").notNull(),
    snapshotTitle: text("snapshot_title"),
    /** Better Auth's scrypt hash of the link's password; null asks for none. */
    passwordHash: text("password_hash"),
    /**
     * Visits by people outside the team, and when the last one was. Nothing
     * about who they were is kept.
     */
    openCount: integer("open_count").notNull().default(0),
    lastOpenedAt: timestamp("last_opened_at"),
    /** Set while the link is turned off, cleared when it is turned back on. */
    revokedAt: timestamp("revoked_at"),
  },
  (t) => [index("sharelinks_entity").on(t.entityType, t.entityId)]
);

export const sharelinkSnapshotTrackAudios = pgTable(
  "sharelink_snapshot_track_audios",
  {
    ...baseTimestamps,
    trackAudioId: integer("track_audio_id")
      .notNull()
      .references(() => trackAudios.id, { onDelete: "cascade" }),
    sharelinkId: integer("sharelink_id")
      .notNull()
      .references(() => sharelinks.id, { onDelete: "cascade" }),
    title: text("title"),
    image: text("image"),
    /** The track's artists as they were; null on a row that never recorded them. */
    artists: jsonb("artists").$type<string[]>(),
    position: integer("position"),
  },
  (t) => [
    primaryKey({ columns: [t.sharelinkId, t.trackAudioId] }),
    unique("dedupe_sharelink_track_numbers").on(t.sharelinkId, t.position),
    index("sharelink_snapshot_track").on(t.trackAudioId),
  ]
);

export type Sharelink = typeof sharelinks.$inferSelect;

/**
 * The columns every reader of a link may have. What only its managers see (the
 * label, who made it, how often it was opened, whether it is off) is added by
 * `managedSharelinkSchema`; the password hash is in neither.
 */
export const sharelinkSchema = createSelectSchema(sharelinks).omit({
  label: true,
  createdBy: true,
  passwordHash: true,
  openCount: true,
  lastOpenedAt: true,
  revokedAt: true,
});
