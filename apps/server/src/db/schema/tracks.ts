import { eq, getColumns, sql } from "drizzle-orm";
import {
  boolean,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  real,
  text,
  timestamp,
  unique,
  uniqueIndex,
  varchar,
} from "drizzle-orm/pg-core";
import {
  createInsertSchema,
  createSelectSchema,
  createUpdateSchema,
} from "drizzle-orm/zod";
import { z } from "zod";
import type { BandEnvelope } from "@workspace/dsp/band-envelope";
import type { ClippedBin, Section, Silence } from "@workspace/dsp/offline";
import type { Spectrum } from "@workspace/dsp/spectrum";
import { assets, assetSchema } from "./assets.js";
import {
  type BlockDocument,
  baseSchema,
  baseSchemaIgnores,
  blockDocumentSchema,
  imageIgnores,
  releaseDateSchema,
  scopeIgnores,
} from "./base.js";
import { commitKindEnum } from "./enums.js";
import {
  rootNoteWireSchema,
  scaleWireSchema,
  tempoWireSchema,
} from "./musical-key.js";
import { priorityLevels } from "./priority-levels.js";
import { projects } from "./projects.js";
import { saves } from "./saves.js";
import { statuses } from "./statuses.js";
import {
  relationTypeSchema,
  trackRelationTypes,
} from "./track-relation-types.js";

export const tracks = pgTable(
  "tracks",
  {
    ...baseSchema,
    title: text("title").notNull(),
    artists: jsonb("artists").$type<string[]>().notNull(),
    /**
     * A level of the project's own priority scale. A level cannot be deleted
     * while rows point at it: deleting one names the level they move to.
     */
    priorityId: integer("priority_id")
      .references(() => priorityLevels.id, { onDelete: "restrict" })
      .notNull(),

    statusId: integer("status_id")
      .default(1)
      .references(() => statuses.id, {
        onDelete: "set default",
      }),

    projectId: integer("project_id")
      .references(() => projects.id, { onDelete: "cascade" })
      .notNull(),

    notes: jsonb("notes").$type<BlockDocument>(),
    notesText: text("notes_text").generatedAlwaysAs(
      sql`regexp_replace(jsonb_path_query_array(notes,'strict $.**.text')::text, '^\\[|\\]$|"', '', 'g')`
    ),

    image: text("image"),

    isrc: varchar("isrc", { length: 26 }),
    iswc: varchar("iswc", { length: 26 }),
    releaseDate: date("release_date"),

    /**
     * The tempo and key a person gave the track. They win over its main
     * session's and over a detected one, and are null where nobody gave any;
     * see `deriveTrackMusicMeta`.
     */
    tempo: numeric("tempo"),
    rootNote: varchar("root_note", { length: 4 }),
    scale: varchar("scale", { length: 64 }),

    /** Carries explicit content (a parental advisory on release). */
    explicit: boolean("explicit").notNull().default(false),

    /**
     * When the track was archived; null while it is live. An archived track
     * leaves the paginated lists and keeps everything else. Its sessions are
     * archived with it, derived from this column rather than stored.
     */
    archivedAt: timestamp("archived_at"),
  },
  (t) => [
    index("tracks_title_trgm").using("gin", t.title.op("gin_trgm_ops")),
    index("tracks_isrc_trgm").using("gin", t.isrc.op("gin_trgm_ops")),
    index("tracks_iswc_trgm").using("gin", t.iswc.op("gin_trgm_ops")),
    index("tracks_notes_text_trgm").using(
      "gin",
      t.notesText.op("gin_trgm_ops")
    ),
    index("tracks_artists_trgm").using(
      "gin",
      sql`regexp_replace(jsonb_path_query_array(${t.artists},'strict $[*]')::text, '^\\[|\\]$|"', '', 'g') gin_trgm_ops`
    ),
    index("tracks_project_updated").on(t.projectId, t.updatedAt),
    index("tracks_project_live_updated")
      .on(t.projectId, t.updatedAt)
      .where(sql`${t.archivedAt} is null`),
    index("tracks_status").on(t.statusId),
    index("tracks_priority").on(t.priorityId),
  ]
);

export type Track = typeof tracks.$inferSelect;
export type NewTrack = typeof tracks.$inferInsert;

const trackDocuments = { artists: true, notes: true } as const;

/** Columns only the archive routes write, so neither create nor edit can set them. */
const trackArchiveIgnores = { archivedAt: true } as const;

const trackMusicFields = {
  tempo: tempoWireSchema,
  rootNote: rootNoteWireSchema,
  scale: scaleWireSchema,
};

export const trackSchema = createSelectSchema(tracks)
  .omit(trackDocuments)
  .extend({
    artists: z.array(z.string()),
    notes: blockDocumentSchema.nullable(),
  });
export const newTrackSchema = createInsertSchema(tracks)
  .omit({
    ...trackDocuments,
    ...baseSchemaIgnores,
    ...imageIgnores,
    ...trackArchiveIgnores,
  })
  .extend({
    ...trackMusicFields,
    title: z.string().trim().min(1),
    // Omitted, the project's default artists, status and explicit flag apply
    // (`createTrack`); every track has a status, since the track response's
    // `status` is not nullable.
    artists: z.array(z.string()).optional(),
    notes: blockDocumentSchema.nullish(),
    releaseDate: releaseDateSchema.nullable().optional(),
    statusId: z.number().int().optional(),
    // Omitted, the project's default level applies.
    priorityId: z.number().int().optional(),
  });
export const editTrackSchema = createUpdateSchema(tracks)
  .omit({
    ...trackDocuments,
    ...baseSchemaIgnores,
    ...scopeIgnores,
    ...imageIgnores,
    ...trackArchiveIgnores,
  })
  .extend({
    ...trackMusicFields,
    title: z.string().trim().min(1).optional(),
    artists: z.array(z.string()).optional(),
    notes: blockDocumentSchema.nullish(),
    releaseDate: releaseDateSchema.nullable().optional(),
    statusId: z.number().int().optional(),
  });

/**
 * A directed relation between two tracks: `fromTrackId` is the derivative,
 * `toTrackId` is the source (track A "remix of" track B). The row is stored
 * once; the inverse label ("remixed by") is derived in the UI.
 */
export const trackRelations = pgTable(
  "track_relations",
  {
    ...baseSchema,
    fromTrackId: integer("from_track_id")
      .references(() => tracks.id, { onDelete: "cascade" })
      .notNull(),
    toTrackId: integer("to_track_id")
      .references(() => tracks.id, { onDelete: "cascade" })
      .notNull(),
    /**
     * A type of the from-track's project's list. A type cannot be deleted
     * while relations use it.
     */
    relationTypeId: integer("relation_type_id")
      .references(() => trackRelationTypes.id, { onDelete: "restrict" })
      .notNull(),
  },
  (t) => [
    uniqueIndex("track_relation_unique").on(
      t.fromTrackId,
      t.toTrackId,
      t.relationTypeId
    ),
    // The unique index leads with `from_track_id`; the inverse direction ("what
    // is derived from this track") needs its own.
    index("track_relations_to_track").on(t.toTrackId),
    index("track_relations_type").on(t.relationTypeId),
  ]
);

export type NewTrackRelation = typeof trackRelations.$inferInsert;

/** A relation row as the relation writes answer it: with the type it carries. */
export const trackRelationSchema = createSelectSchema(trackRelations).extend({
  relationType: relationTypeSchema,
});

export type TrackRelationRow = z.infer<typeof trackRelationSchema>;

// duplicateOfId is a self-reference: declared without .references() to avoid
// TS circular inference, added via foreignKey() in the extra config callback
// (the same pattern comments.ts uses for parentId).
export const trackAudios = pgTable(
  "track_audios",
  {
    ...baseSchema,
    trackId: integer("track_id")
      .references(() => tracks.id, { onDelete: "cascade" })
      .notNull(),
    assetId: integer("asset_id")
      .references(() => assets.id, { onDelete: "cascade" })
      .notNull(),
    /** Given once, when the file is linked, and never changed after. */
    version: integer("version").notNull(),
    /** A short name for the version, such as "Vocal up"; null for none. */
    label: text("label"),
    /** What is different about it, in a sentence or two; null for none. */
    note: text("note"),
    isPrimary: boolean("is_primary").notNull().default(false),
    audioPeaks: jsonb("audio_peaks").$type<number[]>(),
    /** Long-term average spectrum, tilted band levels. Null until first measured from the file. */
    ltas: jsonb("ltas").$type<Spectrum>(),
    /** Playing length in milliseconds. Null until first probed from the file. */
    durationMs: integer("duration_ms"),
    /** Integrated loudness in LUFS. Null until first measured from the file. */
    lufs: real("lufs"),
    /** Loudness range in LU. Null until first measured from the file. */
    lra: real("lra"),
    /** True peak in dBFS. Null until first measured from the file. */
    truePeakDb: real("true_peak_db"),
    /**
     * The `@workspace/dsp` `ANALYSIS_VERSION` this row's measurements were
     * decoded under. Null, or behind the package's current value, marks the
     * row outstanding for another decode.
     */
    analysisVersion: integer("analysis_version"),
    /** Detected tempo in BPM, one decimal. Null until measured, or undetectable. */
    bpm: real("bpm"),
    /** 0..1 confidence in {@link bpm}. */
    bpmConfidence: real("bpm_confidence"),
    /** The first beat of the grid, `0 <= beatOffsetMs < 60000 / bpm`. */
    beatOffsetMs: integer("beat_offset_ms"),
    /** Detected musical key, e.g. `"F♯ minor"`, sharps throughout. */
    musicalKey: text("musical_key"),
    /** 0..1 confidence in {@link musicalKey}. */
    keyConfidence: real("key_confidence"),
    /** Repeat-grouped sections across the track. */
    sections: jsonb("sections").$type<Section[]>(),
    /** Short-term LUFS per second; null seconds are gated below −70 LUFS. */
    loudnessCurve: jsonb("loudness_curve").$type<(number | null)[]>(),
    /** L/R correlation per second, −1..1. */
    correlationCurve: jsonb("correlation_curve").$type<number[]>(),
    /** 50 ms bins that clipped. */
    clipping: jsonb("clipping").$type<ClippedBin[]>(),
    /** Leading and trailing silence, in milliseconds. */
    silence: jsonb("silence").$type<Silence>(),
    /** Dominant pitch per 50 ms, Hz, 0 where unvoiced. */
    pitchTrack: jsonb("pitch_track").$type<number[]>(),
    /** Compact 5-band visualiser envelope per 50 ms frame (base64 packed bytes). */
    bandEnvelope: jsonb("band_envelope").$type<BandEnvelope>(),
    /** Key of the stored spectrogram PNG under `static/analysis/`, or null before one is written. */
    spectrogramKey: text("spectrogram_key"),
    /** Bytes that PNG takes, counted towards the track's project. */
    spectrogramBytes: integer("spectrogram_bytes").notNull().default(0),
    /**
     * The lowest-numbered other current version this one's fingerprint
     * matches (similarity above 0.98, durations within 1 s). Null when no
     * such version exists.
     */
    duplicateOfId: integer("duplicate_of_id"),
    /**
     * Whether the primary was chosen by hand. Only a hand choice pins it; an
     * automatic promotion never moves a pinned primary.
     */
    primaryPinned: boolean("primary_pinned").notNull().default(false),
    /** The save a render of this version was accepted from, or null. */
    bouncedFromSaveId: integer("bounced_from_save_id").references(
      () => saves.id,
      { onDelete: "set null" }
    ),
  },
  (t) => [
    unique("track_audio_asset").on(t.trackId, t.assetId),
    unique("track_audio_version").on(t.trackId, t.version),
    uniqueIndex("one_primary_audio")
      .on(t.trackId, t.isPrimary)
      .where(eq(t.isPrimary, true)),
    index("track_audios_asset").on(t.assetId),
    index("track_audios_track_created").on(t.trackId, t.createdAt),
    index("track_audios_bounced_from").on(t.bouncedFromSaveId),
    index("track_audios_duplicate_of").on(t.duplicateOfId),
    // Every analysis writes a fresh key, so this is never violated by two
    // rows pointing at the same file; it is what the static route resolves a
    // spectrogram request through.
    uniqueIndex("track_audios_spectrogram_key").on(t.spectrogramKey),
    foreignKey({
      columns: [t.duplicateOfId],
      foreignColumns: [t.id],
    }).onDelete("set null"),
  ]
);

/**
 * The highest version number a removed version of the track held; a track that
 * never lost one has no row. The next version is numbered past it, so a number
 * people have written down is never given to another file.
 *
 * A table of its own rather than a column of `tracks`: a removal writes it
 * while holding the track's analysis lock, and a project move holds the
 * `tracks` row while it waits for that lock.
 */
export const retiredTrackVersions = pgTable("retired_track_versions", {
  trackId: integer("track_id")
    .primaryKey()
    .references(() => tracks.id, { onDelete: "cascade" }),
  version: integer("version").notNull(),
});

export type TrackAudio = typeof trackAudios.$inferSelect;
export type NewTrackAudio = typeof trackAudios.$inferInsert;

/**
 * The measurement columns big enough that no read pulls them by default: each
 * is served lazily, through the measures route — `entities/track-audio/
 * measures.ts`'s registry checks its own column set against this list at load
 * time, so the two cannot silently drift apart. Every mask below is derived
 * from this one list rather than repeating the column names of its own.
 */
export const LAZY_TRACK_AUDIO_COLUMNS = [
  "audioPeaks",
  "ltas",
  "sections",
  "loudnessCurve",
  "correlationCurve",
  "clipping",
  "pitchTrack",
  "bandEnvelope",
] as const;

export type LazyTrackAudioColumn = (typeof LAZY_TRACK_AUDIO_COLUMNS)[number];

const SHARED_TRACK_AUDIO_OMITTED = new Set<string>([
  "primaryPinned",
  "bouncedFromSaveId",
  "label",
  "note",
  ...LAZY_TRACK_AUDIO_COLUMNS,
]);

const SHARED_TRACK_AUDIO_OMITTED_WITH_PEAKS = new Set<string>(
  [...SHARED_TRACK_AUDIO_OMITTED].filter((key) => key !== "audioPeaks")
);

type TrackAudioColumns = ReturnType<typeof getColumns<typeof trackAudios>>;

type SharedTrackAudioColumnsBase = Omit<
  TrackAudioColumns,
  | "primaryPinned"
  | "bouncedFromSaveId"
  | "label"
  | "note"
  | LazyTrackAudioColumn
>;

type SharedTrackAudioColumnsWithPeaks = Omit<
  TrackAudioColumns,
  | "primaryPinned"
  | "bouncedFromSaveId"
  | "label"
  | "note"
  | Exclude<LazyTrackAudioColumn, "audioPeaks">
>;

/**
 * A version's columns as a share reader may see them. Project-internal
 * bookkeeping (`primaryPinned`, `bouncedFromSaveId`), the team's own words
 * about a version (`label`, `note`) and all lazy DSP analysis blobs are
 * omitted by default; pass `{ includeAudioPeaks: true }` only for
 * guest share page loads that draw waveforms.
 */
export function sharedTrackAudioColumns(options: {
  includeAudioPeaks: true;
}): SharedTrackAudioColumnsWithPeaks;
export function sharedTrackAudioColumns(options?: {
  includeAudioPeaks?: false;
}): SharedTrackAudioColumnsBase;
export function sharedTrackAudioColumns(options?: {
  includeAudioPeaks?: boolean;
}): SharedTrackAudioColumnsBase | SharedTrackAudioColumnsWithPeaks;
export function sharedTrackAudioColumns(options?: {
  includeAudioPeaks?: boolean;
}) {
  const columns = getColumns(trackAudios);
  const omitted = options?.includeAudioPeaks
    ? SHARED_TRACK_AUDIO_OMITTED_WITH_PEAKS
    : SHARED_TRACK_AUDIO_OMITTED;
  return Object.fromEntries(
    Object.entries(columns).filter(([key]) => !omitted.has(key))
  ) as SharedTrackAudioColumnsBase | SharedTrackAudioColumnsWithPeaks;
}

/** A measured curve on the wire: band centres in Hz and the level per band in dB. */
export const spectrumSchema = z.object({
  hz: z.array(z.number()),
  db: z.array(z.number()),
});

/** A repeat-grouped section of a track. */
export const sectionSchema = z.object({
  startMs: z.number(),
  endMs: z.number(),
  group: z.string(),
});

/** A 50 ms bin whose samples clipped. */
export const clipSchema = z.object({
  binIndex: z.number(),
  samples: z.number(),
  over: z.boolean(),
});

/** Leading and trailing silence, in milliseconds. */
export const silenceSchema = z.object({
  leadMs: z.number(),
  tailMs: z.number(),
});

/** Compact 5-band visualiser envelope on the wire (base64 packed 0..255 bytes). */
export const bandEnvelopeSchema = z.object({
  hopMs: z.number(),
  bands: z.number(),
  data: z.string(),
});

function lazyColumnMask<const V>(value: V): Record<LazyTrackAudioColumn, V> {
  return Object.fromEntries(
    LAZY_TRACK_AUDIO_COLUMNS.map((column) => [column, value])
  ) as Record<LazyTrackAudioColumn, V>;
}

const trackAudioLazyFieldsMask = lazyColumnMask(true);

/** {@link trackAudioLazyFieldsMask}'s keys, for a query's own `columns` filter. */
export const trackAudioLazyColumns = lazyColumnMask(false);

export const trackAudioSchema = createSelectSchema(trackAudios)
  .omit(trackAudioLazyFieldsMask)
  .extend({
    silence: silenceSchema.nullable(),
    /**
     * Whether this version's analysis has not yet completed under the server's
     * current `ANALYSIS_VERSION`.
     */
    analysisOutstanding: z.boolean(),
  });
const bouncedFromSchema = z.object({
  saveId: z.number(),
  /** The session the save belongs to, where the version links back to. */
  sessionId: z.number(),
  sessionName: z.string(),
  savedAt: z.date(),
  commit: z
    .object({
      id: z.number(),
      message: z.string(),
      committedAt: z.date(),
      branch: z.string(),
      kind: z.enum(commitKindEnum.enumValues),
    })
    .nullable(),
  /**
   * What the set has gained on that commit's branch since: how many commits a
   * person made, and the newest one's save. Null when the bounce is current.
   */
  newer: z.object({ commits: z.number(), saveId: z.number() }).nullable(),
});

export type BouncedFrom = z.infer<typeof bouncedFromSchema>;

export const trackAudioWithAssetSchema = trackAudioSchema.extend({
  asset: assetSchema,
  bouncedFrom: bouncedFromSchema.nullable(),
  /** Comment threads on the version nobody has resolved. Left out where the
   *  versions are not listed for choosing between. */
  openComments: z.number().optional(),
});
