import {
  and,
  asc,
  count,
  desc,
  eq,
  getColumns,
  gt,
  inArray,
  isNotNull,
  isNull,
  lt,
  max,
  or,
  type SQL,
  type SQLWrapper,
  sql,
} from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { db, type Tx, withTrash } from "../../db/index.js";
import {
  artworkForTrack,
  artworkForTracks,
  artworkSchema,
  withArtwork,
} from "../../db/queries/artwork.js";
import { recordActivityDiffs } from "../../db/queries/activity.js";
import { defaultStatusId } from "../../db/queries/statuses.js";
import type { HeldValues } from "../types.js";
import {
  fieldBagOf,
  fieldFilterWhere,
  fieldListing,
  valuesFor,
  withFieldValues,
} from "../../db/queries/custom-fields.js";
import { copyLabelsAndFields, copyTitle } from "../../db/queries/duplicate.js";
import { openCommentsOnTrack } from "../../db/queries/feedback.js";
import {
  getEntityLabels,
  getEntityLabelsBatch,
  linkLabelsInProject,
} from "../../db/queries/labels.js";
import { cleanupDeletedEntities } from "../../db/queries/polymorphic-cleanup.js";
import {
  type ArchivedScope,
  archivedScopeSchema,
  type BulkSelection,
  createConcurrencyLimiter,
  type ExpandedGroupKey,
  expandedGroupedIdRows,
  expandedGroupSummaries,
  facetCounts,
  type Facets,
  type GroupKey,
  groupedIdRows,
  groupSummaries,
  hydratePage,
  membershipFilterSql,
  offsetOf,
  ownGroupKey,
  type Paginated,
  paginationQuerySchema,
  parseSort,
  selectionFilters,
  selectionIds,
  selectionNumber,
  selectionScope,
  selectionString,
  settleAll,
  sortTerm,
  statusFilterSql,
  type TableJoin,
  withJoins,
} from "../../db/queries/pagination.js";
import {
  type DefaultableLevel,
  priorityLevelColumns,
  withDefaultLevel,
} from "../../db/queries/priority-levels.js";
import { projectPolicy } from "../../db/queries/project-policy.js";
import { trackHasPlayableAudio } from "../../db/queries/playable.js";
import {
  latestDate,
  sessionSaveStats,
  trackLastActivityAt,
  trackLastTouchedAt,
  trackLastSaveAt,
  trackSaveStats,
} from "../../db/queries/saves.js";
import {
  columnsFilterQuery,
  tracksArtistsTextSql,
} from "../../db/queries/search-match.js";
import {
  getTrackRelationEdges,
  getTrackRelationEdgesBatch,
  trackRelationEdgeSchema,
} from "../../db/queries/track-relations.js";
import {
  projectScope,
  recomputeUsage,
} from "../../db/queries/storage-usage.js";
import {
  hydrateTrackAudios,
  lockTrackVersions,
  spectrogramKeysForTracksMatching,
} from "../../db/queries/track-audios.js";
import {
  assets,
  assetSchema,
  attachedAssetSchema,
  attachmentsWithUploadedBy,
} from "../../db/schema/assets.js";
import { trackAttachments } from "../../db/schema/attachments.js";
import {
  collections,
  collectionSchema,
  collectionTracks,
} from "../../db/schema/collections.js";
import { users } from "../../db/schema/auth.js";
import { entityLabels, labels, labelSchema } from "../../db/schema/labels.js";
import {
  MACHINE_OFFLINE_AFTER_MS,
  machines,
  openOnSchema,
} from "../../db/schema/machines.js";
import { notes, noteSchema } from "../../db/schema/notes.js";
import {
  priorityLevels,
  priorityLevelSchema,
} from "../../db/schema/priority-levels.js";
import { members } from "../../db/schema/projects.js";
import { commits } from "../../db/schema/repos.js";
import { saves } from "../../db/schema/saves.js";
import {
  type Session,
  sessions,
  sessionSchema,
} from "../../db/schema/sessions.js";
import { statuses, statusSchema } from "../../db/schema/statuses.js";
import {
  type NewTrack,
  type Track,
  trackAudioLazyColumns,
  trackAudios,
  trackAudioWithAssetSchema,
  trackRelations,
  tracks,
  trackSchema,
} from "../../db/schema/tracks.js";
import { trash } from "../../db/schema/trash.js";
import type { Range } from "../../lib/ranges.js";
import { removeStoredFiles } from "../../lib/storage.js";
import {
  dateRangeSchema,
  numberRangeSchema,
  type RelationFilter,
  relationFilterSchema,
  trackAuditFilterSchema,
  trackFilterSchema,
} from "./filters.js";

/**
 * Enough of a linked note for the track page to choose between the empty
 * lyrics state and the in-place editor, without opening its encrypted body.
 */
const trackNoteSchema = noteSchema.pick({
  id: true,
  authorId: true,
  lyricsMode: true,
});

const trackStudioMainSessionSchema = sessionSchema.pick({
  id: true,
  name: true,
  daw: true,
  dawName: true,
  dawVersion: true,
  repoId: true,
  main: true,
});

const trackStudioSummarySchema = z.object({
  sessionCount: z.number(),
  commitCount: z.number(),
  saveCount: z.number(),
  lastSaveAt: z.date().nullable(),
  openOn: openOnSchema,
  openSessionId: z.number().nullable(),
  mainSession: trackStudioMainSessionSchema.nullable(),
});

const getTrackSchema = withFieldValues(
  trackSchema.extend({
    status: statusSchema,
    priority: priorityLevelSchema,
    attachments: z.array(attachedAssetSchema),
    sessions: z.array(sessionSchema),
    studio: trackStudioSummarySchema,
    collections: z.array(collectionSchema),
    audios: z.array(trackAudioWithAssetSchema),
    primaryAudio: trackAudioWithAssetSchema.nullable(),
    relations: z.array(trackRelationEdgeSchema),
    labels: z.array(labelSchema),
    note: trackNoteSchema.nullable(),
    /** The track's own, else its main session's — see `deriveTrackMusicMeta`. */
    key: z.string().nullable(),
    keyTonic: z.string().nullable(),
    keyScale: z.string().nullable(),
    bpm: z.string().nullable(),
    /**
     * The track's position within one collection. It belongs to the membership
     * rather than the track, so it is only present on a listing scoped to a
     * collection.
     */
    trackNumber: z.number().nullable().optional(),
  })
);

/**
 * A session as it appears on a track in a listing: enough to render the
 * sessions chips and derive the track's key and tempo. The full rows are
 * fetched from `GET /tracks/:id/sessions` when a track's sub-rows open.
 */
const trackSessionSummarySchema = sessionSchema.pick({
  id: true,
  name: true,
  trackId: true,
  main: true,
  rootNote: true,
  scale: true,
  tempo: true,
});

/**
 * A collection as a listed track names it: enough to link the chip, and the
 * cover the track falls back to when it has none of its own.
 */
const listTrackCollectionSchema = collectionSchema.pick({
  id: true,
  title: true,
  image: true,
});

/**
 * A track as a listing returns it: every scalar the table's columns render
 * plus the joined rows its cells link to. What the detail response adds — the
 * notes document, the attachments, and the audio rows with their assets — is
 * per-track weight that a page of fifty would carry fifty times over for
 * cells that do not exist.
 */
export const listTrackSchema = withFieldValues(
  trackSchema.omit({ notes: true, notesText: true }).extend({
    status: statusSchema.nullable(),
    priority: priorityLevelSchema,
    collections: z.array(listTrackCollectionSchema),
    sessions: z.array(trackSessionSummarySchema),
    relations: z.array(trackRelationEdgeSchema),
    labels: z.array(labelSchema),
    key: z.string().nullable(),
    keyTonic: z.string().nullable(),
    keyScale: z.string().nullable(),
    bpm: z.string().nullable(),
    /** What was measured in the primary audio, for a track with no `key` or
     *  `bpm` of its own; null until measured. */
    detectedKey: z.string().nullable(),
    detectedBpm: z.number().nullable(),
    trackNumber: z.number().nullable().optional(),
    /** Integrated loudness of the primary audio, null until measured. */
    lufs: z.number().nullable(),
    /** The primary audio's version number, null with no primary audio. */
    primaryVersion: z.number().nullable(),
    /** How long the primary audio runs, null until measured. */
    durationMs: z.number().nullable(),
    /** The version the primary audio's fingerprint duplicates, null when it
     *  is not a duplicate or has no primary audio. */
    duplicateOfVersion: z.number().nullable(),
    /** The newest save across the track's sessions, null with none. */
    lastSaveAt: z.date().nullable(),
    /** How many saves the track's sessions have recorded. */
    saveCount: z.number(),
    /** The newest of the track's last save, its last audio version and its `updatedAt`. */
    lastActivityAt: z.date(),
    /** Whether the track has a non-empty notes document. */
    hasNotes: z.boolean(),
    /** Whether the track has a linked lyrics note. */
    hasLyrics: z.boolean(),
    /** How many audio versions are linked to the track. */
    audioCount: z.number(),
    /** Comment threads nobody has resolved, on the song and on every version. */
    openComments: z.number(),
    /** Whether the track has a version or an audio attachment to play. */
    hasPlayableAudio: z.boolean(),
    /** The newest version's number, null with no audio. */
    latestVersion: z.number().nullable(),
  })
);

export type ListTrack = z.infer<typeof listTrackSchema>;

type MusicFields = Pick<Session, "rootNote" | "scale" | "tempo">;

/**
 * The key and tempo a track goes by: what a person gave the track, else what
 * its main session (the DAW project file) says. Composes the wire values the
 * API exposes: `key` as "<root note> <scale>" for search and sorting, its two
 * halves as `keyTonic` and `keyScale` for a reader that spells the key its own
 * way, and `bpm` as the raw tempo. A key is taken whole from one of the two,
 * so a root note never pairs with the other's scale.
 */
export function deriveTrackMusicMeta(
  track: MusicFields,
  sessions: (MusicFields & Pick<Session, "main">)[]
): {
  key: string | null;
  keyTonic: string | null;
  keyScale: string | null;
  bpm: string | null;
} {
  const main = sessions.find((s) => s.main);
  const keyed = track.rootNote || track.scale ? track : main;
  const keyTonic = keyed?.rootNote || null;
  const keyScale = keyed?.scale || null;
  const key = [keyTonic, keyScale].filter(Boolean).join(" ") || null;
  return { key, keyTonic, keyScale, bpm: track.tempo ?? main?.tempo ?? null };
}

/**
 * Every session belonging to a track, in the order the table shows its
 * sub-rows: the main session first, then most recently updated. Serves the
 * expand-a-track fetch, so it returns whole session rows where the track
 * listing carries only `trackSessionSummarySchema`.
 */
export const trackSessionSchema = sessionSchema.extend({
  /** The session's newest save, or null when it has none. */
  lastSaveAt: z.date().nullable(),
  saveCount: z.number(),
});

export type TrackSession = z.infer<typeof trackSessionSchema>;

/** A track's sessions: the main one, then the one worked on last. */
export async function getTrackSessions(
  trackId: number
): Promise<TrackSession[]> {
  const rows = await db.query.sessions.findMany({ where: { trackId } });
  const stats = await sessionSaveStats(rows.map((row) => row.id));
  const workedOn = (row: TrackSession) =>
    (row.lastSaveAt ?? row.localFileUpdatedAt ?? row.updatedAt).getTime();
  return rows
    .map((row) => ({
      ...row,
      lastSaveAt: stats.get(row.id)?.lastSaveAt ?? null,
      saveCount: stats.get(row.id)?.saveCount ?? 0,
    }))
    .sort(
      (a, b) =>
        Number(b.main) - Number(a.main) ||
        workedOn(b) - workedOn(a) ||
        b.id - a.id
    );
}

/** A track with everything its page reads. */
export const trackDetailSchema = withArtwork(getTrackSchema);

export type TrackDetail = z.infer<typeof trackDetailSchema>;

async function trackStudioSummary(
  trackSessions: Session[]
): Promise<z.infer<typeof trackStudioSummarySchema>> {
  if (trackSessions.length === 0) {
    return {
      sessionCount: 0,
      commitCount: 0,
      saveCount: 0,
      lastSaveAt: null,
      openOn: null,
      openSessionId: null,
      mainSession: null,
    };
  }

  const sessionIds = trackSessions.map((s) => s.id);
  const chosen =
    trackSessions.find((s) => s.main) ??
    [...trackSessions].sort(
      (a, b) => b.updatedAt.getTime() - a.updatedAt.getTime()
    )[0]!;

  const onlineSince = new Date(Date.now() - MACHINE_OFFLINE_AFTER_MS);
  const [[saveRow], [commitRow], [openRow]] = await Promise.all([
    db
      .select({ saveCount: count(), lastSaveAt: max(saves.fileUpdatedAt) })
      .from(saves)
      .where(inArray(saves.sessionId, sessionIds)),
    db
      .select({ commitCount: count() })
      .from(commits)
      .where(inArray(commits.sessionId, sessionIds)),
    db
      .select({
        sessionId: sessions.id,
        machine: machines.name,
        ownerId: users.id,
        ownerName: users.name,
      })
      .from(machines)
      .innerJoin(sessions, eq(sessions.id, machines.openSessionId))
      .innerJoin(
        members,
        and(
          eq(members.userId, machines.userId),
          eq(members.projectId, sessions.projectId)
        )
      )
      .innerJoin(users, eq(users.id, machines.userId))
      .where(
        and(
          inArray(machines.openSessionId, sessionIds),
          isNull(machines.removedAt),
          gt(machines.lastSeenAt, onlineSince)
        )
      )
      .orderBy(desc(machines.lastSeenAt))
      .limit(1),
  ]);

  return {
    sessionCount: trackSessions.length,
    commitCount: commitRow?.commitCount ?? 0,
    saveCount: saveRow?.saveCount ?? 0,
    lastSaveAt: saveRow?.lastSaveAt ?? null,
    openOn: openRow
      ? {
          machine: openRow.machine,
          owner: { id: openRow.ownerId, name: openRow.ownerName },
        }
      : null,
    openSessionId: openRow?.sessionId ?? null,
    mainSession: {
      id: chosen.id,
      name: chosen.name,
      daw: chosen.daw,
      dawName: chosen.dawName,
      dawVersion: chosen.dawVersion,
      repoId: chosen.repoId,
      main: chosen.main,
    },
  };
}

export async function getTrack(trackId: number): Promise<TrackDetail> {
  const result = await db.query.tracks.findFirst({
    with: {
      sessions: true,
      attachments: attachmentsWithUploadedBy,
      // Every lazy measure (`audio_peaks` alone is ~90 KB per version) is read
      // only through the measures route; `trackAudioSchema` omits them too.
      audios: {
        columns: trackAudioLazyColumns,
        with: { asset: true },
      },
      primaryAudio: {
        columns: trackAudioLazyColumns,
        with: { asset: true },
      },
      status: true,
      priority: { columns: priorityLevelColumns },
      collections: true,
      note: { columns: { id: true, authorId: true, lyricsMode: true } },
    },
    where: {
      id: trackId,
    },
  });

  if (!result) throw new HTTPException(404);

  const primaryInAudios =
    result.primaryAudio != null &&
    result.audios.some((audio) => audio.id === result.primaryAudio!.id);

  const [relations, labels, artwork, fields, studio, audios, extraPrimary] =
    await Promise.all([
      getTrackRelationEdges(trackId),
      getEntityLabels("track", trackId),
      artworkForTrack(result),
      fieldBagOf("track", trackId),
      trackStudioSummary(result.sessions),
      hydrateTrackAudios(result.audios),
      result.primaryAudio && !primaryInAudios
        ? hydrateTrackAudios([result.primaryAudio])
        : Promise.resolve([]),
    ]);

  const primaryAudio =
    result.primaryAudio == null
      ? null
      : (audios.find((audio) => audio.id === result.primaryAudio!.id) ??
        extraPrimary[0] ??
        null);

  return {
    ...result,
    studio,
    audios,
    primaryAudio,
    ...deriveTrackMusicMeta(result, result.sessions),
    relations,
    labels,
    artwork,
    fields,
  };
}

export const trackAttachmentsSchema = z.array(assetSchema);

/** A track's attached assets, newest first. */
export async function getTrackAttachments(
  trackId: number
): Promise<(typeof assets.$inferSelect)[]> {
  return db
    .select(getColumns(assets))
    .from(trackAttachments)
    .innerJoin(assets, eq(trackAttachments.assetId, assets.id))
    .where(eq(trackAttachments.trackId, trackId))
    .orderBy(desc(assets.createdAt));
}

/** The bare track row, no relations — for diffing before an update. */
export async function getTrackRow(
  trackId: number,
  executor: Pick<typeof db, "select"> = db
): Promise<Track | undefined> {
  const [row] = await executor
    .select()
    .from(tracks)
    .where(eq(tracks.id, trackId));
  return row;
}

export async function updateTrack(
  trackId: number,
  track: Partial<NewTrack>,
  executor: Pick<typeof db, "update"> = db
): Promise<Track> {
  const [result] = await executor
    .update(tracks)
    .set(track)
    .where(eq(tracks.id, trackId))
    .returning();

  if (!result) throw new HTTPException(404);

  return result;
}

export async function updateTrackStatus(
  trackId: number,
  status: { statusId: number }
): Promise<Track> {
  return updateTrack(trackId, status);
}

/**
 * Deletes a track in the trash for good; one that is not there, or has not
 * been since before `trashedBefore`, is a 404 and is left alone. Its entry is
 * locked first, so a restore either comes before and keeps the track or finds
 * it gone. Cascading FKs handle its attachments (track_attachments
 * onDelete: cascade) and relations; its sessions were let go when it was
 * trashed. Label links have no FK to the track and are cleared explicitly.
 * Lyrics whose author is gone have nobody left to go back to, and go too.
 *
 * A track's versions (`track_audios`) cascade with it, taking any spectrogram
 * PNGs they named; those are read before the delete and removed once it has
 * committed, the same split every stored-file cleanup in the codebase uses.
 * The delete takes them under the locks every writer of a track's versions
 * holds first ({@link lockTrackVersions}), so it queues behind one of them
 * rather than deadlocking against it.
 */
export async function purgeTrack(
  trackId: number,
  trashedBefore?: Date
): Promise<Track> {
  const { result, spectrogramKeys } = await withTrash(async (tx) => {
    await lockTrackVersions(tx, [trackId]);
    const [entry] = await tx
      .select({ links: trash.links })
      .from(trash)
      .where(
        and(
          eq(trash.trackId, trackId),
          trashedBefore && lt(trash.trashedAt, trashedBefore)
        )
      )
      .for("update");
    if (!entry) throw new HTTPException(404);
    // Read spectrogram keys under the version lock so a concurrent analysis
    // committing right before delete cannot orphan its newly written PNG.
    const keys = await spectrogramKeysForTracksMatching(
      eq(tracks.id, trackId),
      tx
    );
    await cleanupDeletedEntities(tx, "track", trackId);
    const [deleted] = await tx
      .delete(tracks)
      .where(eq(tracks.id, trackId))
      .returning();

    if (!deleted) throw new HTTPException(404);

    if (entry.links.lyrics) {
      await tx
        .delete(notes)
        .where(
          and(
            eq(notes.id, entry.links.lyrics.noteId),
            isNull(notes.authorId),
            isNull(notes.trackId)
          )
        );
    }

    return { result: deleted, spectrogramKeys: keys };
  });

  // The versions cascaded with the track, taking spectrogram bytes no
  // statement here could subtract; the project's counter is re-derived instead.
  await recomputeUsage([projectScope(result.projectId)]);

  await removeStoredFiles(spectrogramKeys);

  return result;
}

/**
 * A track as a create names it; whatever it leaves out, the project's policy
 * fills, and its priority the project's default level.
 */
export type TrackCreate = Omit<DefaultableLevel<NewTrack>, "artists"> & {
  artists?: string[];
};

/**
 * Creates a track, filling what the body leaves out from the project's
 * defaults: artists, the explicit flag, a status the project can use (one it
 * no longer has falls to its first status) and the project's default
 * priority level, and the default labels it still has, linked in the same
 * transaction as the row.
 */
export async function createTrack(
  track: TrackCreate,
  existingTx?: Tx
): Promise<Track> {
  const { defaults } = await projectPolicy(track.projectId);
  const statusId =
    track.statusId === undefined
      ? await defaultStatusId(
          track.projectId,
          defaults.trackStatusId,
          existingTx
        )
      : track.statusId;

  const run = async (tx: Tx) => {
    const [result] = await tx
      .insert(tracks)
      .values(
        await withDefaultLevel(
          {
            ...track,
            artists: track.artists ?? defaults.artists,
            explicit: track.explicit ?? defaults.explicit,
            statusId,
          },
          tx
        )
      )
      .returning();

    if (!result) throw new Error("Failed to create track");

    await linkLabelsInProject(
      tx,
      result.projectId,
      "track",
      result.id,
      defaults.labelIds
    );
    return result;
  };

  return existingTx ? run(existingTx) : db.transaction(run);
}

/** Copies a track: see `EntityModule.duplicate`. */
export async function duplicateTrack(
  id: number,
  tx: Tx,
  title?: string
): Promise<Track> {
  const [original] = await tx.select().from(tracks).where(eq(tracks.id, id));
  if (!original) throw new HTTPException(404, { message: "Track not found" });

  const { projectId } = original;
  const [copy] = await tx
    .insert(tracks)
    .values({
      projectId,
      title: title ?? (await copyTitle(tx, tracks, projectId, original.title)),
      artists: original.artists,
      priorityId: original.priorityId,
      statusId: original.statusId,
      notes: original.notes,
      image: original.image,
      explicit: original.explicit,
      tempo: original.tempo,
      rootNote: original.rootNote,
      scale: original.scale,
    })
    .returning();
  if (!copy) throw new Error("Failed to copy track");

  await copyLabelsAndFields(tx, "track", projectId, id, copy.id);
  return copy;
}

/*
 * The project-scoped track listing: sort keys, groupings, filters, the
 * paginated page, the bulk writes and the summary list.
 */

const ofMainSession = (value: SQL) =>
  sql`(select ${value} from ${sessions} where ${sessions.trackId} = ${tracks.id} and ${sessions.main} = true limit 1)`;

const ofPrimaryAudio = (value: SQL) =>
  sql`(select ${value} from ${trackAudios} where ${trackAudios.trackId} = ${tracks.id} and ${trackAudios.isPrimary} = true)`;

const joinedKey = (rootNote: SQL, scale: SQL) =>
  sql`nullif(trim(concat_ws(' ', ${rootNote}, ${scale})), '')`;

/**
 * The key and tempo a listing sorts and filters by, which is what its cells
 * show: the track's own, else its main session's (`deriveTrackMusicMeta`),
 * else the ones detected in its primary audio. A detected key is respelt from
 * the estimator's `F♯ minor` to the stored `F# Minor`.
 */
const shownKey = sql`coalesce(${joinedKey(sql`${tracks.rootNote}`, sql`${tracks.scale}`)}, ${ofMainSession(joinedKey(sql`${sessions.rootNote}`, sql`${sessions.scale}`))}, ${ofPrimaryAudio(sql`initcap(replace(${trackAudios.musicalKey}, '♯', '#'))`)})`;
const shownBpm = sql`coalesce(${tracks.tempo}, ${ofMainSession(sql`${sessions.tempo}`)}, ${ofPrimaryAudio(sql`${trackAudios.bpm}::numeric`)})`;

const primaryAudioLufs = ofPrimaryAudio(sql`${trackAudios.lufs}`);

/**
 * "Saves" counts the saves of every session on the track. Like
 * `primaryAudioLufs` and `trackLastSaveAt` it is a correlated subquery rather
 * than a join, so it sorts a grouped page as well as a plain one.
 */
const trackSaveCount = sql`(select count(*) from ${saves} join ${sessions} on ${sessions.id} = ${saves.sessionId} where ${sessions.trackId} = ${tracks.id})`;

const trackSortColumns = {
  id: tracks.id,
  title: tracks.title,
  artists: sql`nullif(lower(${tracksArtistsTextSql}), '')`,
  priority: priorityLevels.rank,
  bpm: shownBpm,
  key: shownKey,
  isrc: tracks.isrc,
  iswc: tracks.iswc,
  releaseDate: tracks.releaseDate,
  explicit: tracks.explicit,
  tracks: sessions.tracksCount,
  status: statuses.rank,
  lufs: primaryAudioLufs,
  lastSaveAt: trackLastSaveAt,
  saveCount: trackSaveCount,
  openComments: openCommentsOnTrack,
  lastActivityAt: trackLastActivityAt,
  createdAt: tracks.createdAt,
  updatedAt: tracks.updatedAt,
} as const;

const statusJoin: TableJoin = {
  table: statuses,
  on: eq(tracks.statusId, statuses.id),
};

const priorityJoin: TableJoin = {
  table: priorityLevels,
  on: eq(tracks.priorityId, priorityLevels.id),
};

const mainSessionJoin: TableJoin = {
  table: sessions,
  on: sql`${sessions.trackId} = ${tracks.id} and ${sessions.main} = true`,
};

/**
 * The joins a track sort key reads beyond `tracks`, applied by the plain and
 * the grouped page alike. A key absent here needs none.
 */
const trackSortJoins: Partial<
  Record<keyof typeof trackSortColumns, readonly TableJoin[]>
> = {
  status: [statusJoin],
  priority: [priorityJoin],
  tracks: [mainSessionJoin],
};

const trackGroupKeys: Record<string, GroupKey> = {
  status: {
    keyColumn: tracks.statusId,
    orderColumn: statuses.rank,
    labelColumn: statuses.name,
    joins: [statusJoin],
    noneLabel: "No status",
  },
  priority: {
    keyColumn: tracks.priorityId,
    orderColumn: priorityLevels.rank,
    labelColumn: priorityLevels.name,
    joins: [priorityJoin],
    noneLabel: "No priority",
  },
};

/**
 * Many-to-many groupings for tracks. `label` expands through `entity_labels`;
 * `collection` through `collection_tracks`; `artist` unnests the `artists`
 * jsonb array, keying and labelling by the artist name itself.
 */
const trackExpandedGroupKeys: Record<string, ExpandedGroupKey> = {
  label: {
    pairs: sql`
      select ${entityLabels.entityId} as entity_id,
             ${entityLabels.labelId} as key,
             ${labels.name} as label
      from ${entityLabels}
      join ${labels} on ${labels.id} = ${entityLabels.labelId}
      where ${entityLabels.entityType} = 'track'
    `,
    noneLabel: "No labels",
  },
  collection: {
    pairs: sql`
      select ${collectionTracks.trackId} as entity_id,
             ${collectionTracks.collectionId} as key,
             ${collections.title} as label
      from ${collectionTracks}
      join ${collections} on ${collections.id} = ${collectionTracks.collectionId}
    `,
    noneLabel: "No collection",
  },
  artist: {
    pairs: sql`
      select ${tracks.id} as entity_id,
             artist.value as key,
             artist.value as label
      from ${tracks},
           jsonb_array_elements_text(${tracks.artists}) as artist(value)
    `,
    noneLabel: "No artists",
  },
};

/**
 * Every key a track listing sorts by: the joined columns above, plus
 * `trackNumber`, which has no column of its own — it orders by the track's
 * number inside the collection a `collection` filter names. One array so the
 * whitelist `parseSort` enforces and the keys callers are offered cannot
 * drift apart.
 */
export const trackSortKeys: readonly string[] = [
  ...Object.keys(trackSortColumns),
  "trackNumber",
];

/** Every key a track listing groups by, across both the plain and expanded maps. */
export const trackGroupColumns: readonly string[] = [
  ...Object.keys(trackGroupKeys),
  ...Object.keys(trackExpandedGroupKeys),
];

type TrackFilters = {
  q?: string;
  status?: number;
  priority?: number[];
  collection?: number;
  relation?: RelationFilter;
  label?: number;
  artist?: string;
  explicit?: boolean;
  key?: string;
  bpm?: Range<number>;
  lufs?: Range<number>;
  releaseDate?: Range<string>;
  unlabeled?: boolean;
  uncollected?: boolean;
  hasNotes?: boolean;
  hasLyrics?: boolean;
  hasImage?: boolean;
  hasAudio?: boolean;
  openComments?: boolean;
  hasSessions?: boolean;
  archived?: ArchivedScope;
};

/**
 * Query parameters `GET /projects/:id/tracks/paginated` takes. Loose, so the
 * `cf_<id>` filters a project's own fields add reach the page.
 */
export const trackQuerySchema = paginationQuerySchema
  .extend({
    ...trackFilterSchema.shape,
    ...trackAuditFilterSchema.shape,
    archived: archivedScopeSchema.optional(),
  })
  .loose();

export type TrackQuery = z.infer<typeof trackQuerySchema>;

/**
 * The archived scope of a track listing: live tracks unless `only` asks for
 * the archived ones or `include` for both.
 */
export function trackArchivedScope(
  scope: ArchivedScope | undefined
): SQL | undefined {
  if (scope === "include") return undefined;
  return scope === "only"
    ? isNotNull(tracks.archivedAt)
    : isNull(tracks.archivedAt);
}

/** `label` matches tracks carrying that label id. */
function labelFilterSql(labelId: number | undefined): SQL | undefined {
  if (labelId == null) return undefined;
  return sql`exists (select 1 from ${entityLabels} where ${entityLabels.entityType} = 'track' and ${entityLabels.entityId} = ${tracks.id} and ${entityLabels.labelId} = ${labelId})`;
}

/** `artist` matches an exact member of the track's `artists` array. */
function artistFilterSql(artist: string | undefined): SQL | undefined {
  if (!artist) return undefined;
  return sql`${tracks.artists} @> ${JSON.stringify([artist])}::jsonb`;
}

/** How many of the tracks `where` admits credit each artist, keyed by name. */
function artistCounts(where: SQL | undefined) {
  return db
    .select({
      key: sql<string>`artist.value`,
      value: sql<number>`count(distinct ${tracks.id})`,
    })
    .from(tracks)
    .innerJoin(
      sql`jsonb_array_elements_text(${tracks.artists}) as artist(value)`,
      sql`true`
    )
    .where(where)
    .groupBy(sql`artist.value`);
}

/**
 * Every artist credited on a project's tracks, archived ones included, most
 * credited first and then by name. It is the vocabulary a track's artist
 * picker suggests from, so a credit reuses an existing spelling rather than
 * splitting the `artist` filter across two.
 */
export async function getProjectArtists(projectId: number): Promise<string[]> {
  const rows = await artistCounts(eq(tracks.projectId, projectId)).orderBy(
    desc(sql`count(distinct ${tracks.id})`),
    asc(sql`artist.value`)
  );
  return rows.map((row) => row.key);
}

function explicitFilterSql(explicit: boolean | undefined): SQL | undefined {
  return explicit == null ? undefined : eq(tracks.explicit, explicit);
}

/** Rows whose `value` is within `range`, either end of which may be open. */
function rangeFilterSql(
  value: SQLWrapper,
  range: Range<number | string> | undefined
): SQL | undefined {
  if (!range) return undefined;
  return and(
    range.from === null ? undefined : sql`${value} >= ${range.from}`,
    range.to === null ? undefined : sql`${value} <= ${range.to}`
  );
}

function keyFilterSql(key: string | undefined): SQL | undefined {
  return key ? eq(shownKey, key) : undefined;
}

function bpmFilterSql(bpm: Range<number> | undefined): SQL | undefined {
  return rangeFilterSql(shownBpm, bpm);
}

function collectionFilterSql(
  collectionId: number | undefined
): SQL | undefined {
  if (collectionId == null) return undefined;
  return sql`exists (select 1 from ${collectionTracks} where ${collectionTracks.trackId} = ${tracks.id} and ${collectionTracks.collectionId} = ${collectionId})`;
}

/**
 * `relation=any` matches tracks that touch any relation row on either end;
 * `relation=<type id>` narrows that to one relation type.
 */
function relationFilterSql(
  relation: RelationFilter | undefined
): SQL | undefined {
  if (relation === undefined) return undefined;
  const typePredicate =
    relation === "any"
      ? sql``
      : sql` and ${trackRelations.relationTypeId} = ${relation}`;
  return sql`exists (select 1 from ${trackRelations} where (${trackRelations.fromTrackId} = ${tracks.id} or ${trackRelations.toTrackId} = ${tracks.id})${typePredicate})`;
}

/** True when `tracks.notes` holds a non-empty JSON block array. */
const trackHasNotesSql = sql<boolean>`coalesce(jsonb_typeof(${tracks.notes}) = 'array' and jsonb_array_length(${tracks.notes}) > 0, false)`;

const trackHasLabelsSql = sql<boolean>`exists (select 1 from ${entityLabels} where ${entityLabels.entityType} = 'track' and ${entityLabels.entityId} = ${tracks.id})`;
const trackHasCollectionSql = sql<boolean>`exists (select 1 from ${collectionTracks} where ${collectionTracks.trackId} = ${tracks.id})`;
const trackHasLyricsSql = sql<boolean>`exists (select 1 from ${notes} where ${notes.trackId} = ${tracks.id})`;
const trackHasAudioSql = sql<boolean>`exists (select 1 from ${trackAudios} where ${trackAudios.trackId} = ${tracks.id})`;
const trackHasOpenCommentsSql = sql<boolean>`${openCommentsOnTrack} > 0`;
const trackHasSessionsSql = sql<boolean>`exists (select 1 from ${sessions} where ${sessions.trackId} = ${tracks.id})`;

function booleanPredicateSql(
  flag: boolean | undefined,
  whenTrue: SQL
): SQL | undefined {
  if (flag == null) return undefined;
  return flag ? whenTrue : sql`not (${whenTrue})`;
}

function unlabeledFilterSql(unlabeled: boolean | undefined): SQL | undefined {
  if (unlabeled == null) return undefined;
  return unlabeled ? sql`not (${trackHasLabelsSql})` : trackHasLabelsSql;
}

function uncollectedFilterSql(
  uncollected: boolean | undefined
): SQL | undefined {
  if (uncollected == null) return undefined;
  return uncollected
    ? sql`not (${trackHasCollectionSql})`
    : trackHasCollectionSql;
}

function hasImageFilterSql(hasImage: boolean | undefined): SQL | undefined {
  if (hasImage == null) return undefined;
  return hasImage ? isNotNull(tracks.image) : isNull(tracks.image);
}

function trackQueryFilterSql(q: string | undefined): SQL | undefined {
  return columnsFilterQuery(
    [
      tracks.title,
      tracksArtistsTextSql,
      tracks.isrc,
      tracks.iswc,
      tracks.notesText,
    ],
    q
  );
}

/** The `where` predicate shared by the tracks page query and the bulk writes. */
function tracksWhere(projectId: number, f: TrackFilters): SQL | undefined {
  return and(
    eq(tracks.projectId, projectId),
    trackArchivedScope(f.archived),
    trackQueryFilterSql(f.q),
    statusFilterSql(tracks.statusId, f.status),
    membershipFilterSql(tracks.priorityId, f.priority),
    collectionFilterSql(f.collection),
    relationFilterSql(f.relation),
    labelFilterSql(f.label),
    artistFilterSql(f.artist),
    explicitFilterSql(f.explicit),
    keyFilterSql(f.key),
    bpmFilterSql(f.bpm),
    rangeFilterSql(primaryAudioLufs, f.lufs),
    rangeFilterSql(tracks.releaseDate, f.releaseDate),
    unlabeledFilterSql(f.unlabeled),
    uncollectedFilterSql(f.uncollected),
    booleanPredicateSql(f.hasNotes, trackHasNotesSql),
    booleanPredicateSql(f.hasLyrics, trackHasLyricsSql),
    hasImageFilterSql(f.hasImage),
    booleanPredicateSql(f.hasAudio, trackHasAudioSql),
    booleanPredicateSql(f.openComments, trackHasOpenCommentsSql),
    booleanPredicateSql(f.hasSessions, trackHasSessionsSql)
  );
}

/**
 * What a track listing reads before it reads any row: the filters the query
 * names, and its rows' ids in the order it lists them. The page and the play
 * queue made from it share this, so what plays is what is shown.
 */
async function trackListing(projectId: number, query: TrackQuery) {
  const fields = await fieldListing("track", projectId, query);
  const sort = parseSort(query.sort, [...trackSortKeys, ...fields.sortKeys]);

  const base = and(
    eq(tracks.projectId, projectId),
    trackArchivedScope(query.archived)
  );
  // Every active filter, tagged with the dimension it narrows. The rows apply
  // all of them; a facet applies all but its own dimension's, so it keeps
  // counting the options its own filter would otherwise hide.
  const filters: { dimension: string; where: SQL | undefined }[] = [
    {
      dimension: "q",
      where: trackQueryFilterSql(query.q),
    },
    {
      dimension: "status",
      where: statusFilterSql(tracks.statusId, query.status),
    },
    {
      dimension: "priority",
      where: membershipFilterSql(tracks.priorityId, query.priority),
    },
    { dimension: "collection", where: collectionFilterSql(query.collection) },
    { dimension: "relation", where: relationFilterSql(query.relation) },
    { dimension: "label", where: labelFilterSql(query.label) },
    { dimension: "artist", where: artistFilterSql(query.artist) },
    { dimension: "explicit", where: explicitFilterSql(query.explicit) },
    { dimension: "key", where: keyFilterSql(query.key) },
    { dimension: "bpm", where: bpmFilterSql(query.bpm) },
    { dimension: "lufs", where: rangeFilterSql(primaryAudioLufs, query.lufs) },
    {
      dimension: "releaseDate",
      where: rangeFilterSql(tracks.releaseDate, query.releaseDate),
    },
    { dimension: "unlabeled", where: unlabeledFilterSql(query.unlabeled) },
    {
      dimension: "uncollected",
      where: uncollectedFilterSql(query.uncollected),
    },
    {
      dimension: "hasNotes",
      where: booleanPredicateSql(query.hasNotes, trackHasNotesSql),
    },
    {
      dimension: "hasLyrics",
      where: booleanPredicateSql(query.hasLyrics, trackHasLyricsSql),
    },
    { dimension: "hasImage", where: hasImageFilterSql(query.hasImage) },
    {
      dimension: "hasAudio",
      where: booleanPredicateSql(query.hasAudio, trackHasAudioSql),
    },
    {
      dimension: "openComments",
      where: booleanPredicateSql(query.openComments, trackHasOpenCommentsSql),
    },
    {
      dimension: "hasSessions",
      where: booleanPredicateSql(query.hasSessions, trackHasSessionsSql),
    },
    { dimension: "fields", where: fields.where() },
  ];
  const whereExcept = (dimension?: string) =>
    and(
      base,
      ...filters.filter((f) => f.dimension !== dimension).map((f) => f.where)
    );
  const where = whereExcept();

  // A collection is an ordered tracklist, so its own page defaults to track
  // order rather than the unscoped listing's default, most recently worked on
  // first. Outside a collection filter, `sort=trackNumber` has no collection to read from and
  // falls back to the default order instead of binding `undefined`.
  const collectionNumberSql =
    query.collection != null
      ? sql`(select ${collectionTracks.trackNumber} from ${collectionTracks} where ${collectionTracks.trackId} = ${tracks.id} and ${collectionTracks.collectionId} = ${query.collection})`
      : null;
  const defaultOrderKey = collectionNumberSql ?? trackLastActivityAt;
  const newestFirst = !sort && collectionNumberSql == null;
  const fieldSort = sort ? fields.sort(sort.key) : undefined;
  const orderKey = sort
    ? (fieldSort?.order ??
      (sort.key === "trackNumber"
        ? (collectionNumberSql ?? defaultOrderKey)
        : trackSortColumns[sort.key as keyof typeof trackSortColumns]))
    : defaultOrderKey;
  const group = query.groupBy
    ? (ownGroupKey(trackGroupKeys, query.groupBy) ??
      fields.group(query.groupBy) ??
      null)
    : null;
  const expandedGroup = query.groupBy
    ? (ownGroupKey(trackExpandedGroupKeys, query.groupBy) ?? null)
    : null;
  const sortJoins = sort
    ? (fieldSort?.joins ??
      trackSortJoins[sort.key as keyof typeof trackSortColumns] ??
      [])
    : [];
  const sortSql = [
    sortTerm(orderKey, sort?.desc ?? newestFirst),
    newestFirst ? desc(tracks.id) : asc(tracks.id),
  ];

  /** The ids in order, `window` of them; a grouped listing is never paged. */
  const listIds = async (window?: {
    limit: number;
    offset: number;
  }): Promise<number[]> => {
    if (expandedGroup) {
      const pairs = await expandedGroupedIdRows(
        tracks,
        tracks.id,
        expandedGroup,
        where,
        sortSql,
        sortJoins
      );
      return [...new Set(pairs.map((p) => p.id))];
    }
    if (group) {
      return groupedIdRows(tracks, tracks.id, group, where, sortSql, sortJoins);
    }
    const ordered = withJoins(
      db.select({ id: tracks.id }).from(tracks).$dynamic(),
      sortJoins
    )
      .where(where)
      .orderBy(...sortSql);
    const idRows = await (window
      ? ordered.limit(window.limit).offset(window.offset)
      : ordered);
    return idRows.map((r) => r.id);
  };

  return { fields, whereExcept, where, group, expandedGroup, listIds };
}

/**
 * Every track of a listing by id, in the order the listing shows them, each
 * once however many groups it is under.
 */
export async function getTrackListIds(
  projectId: number,
  query: TrackQuery
): Promise<number[]> {
  const { listIds } = await trackListing(projectId, query);
  return listIds();
}

export async function getTracksPage(
  projectId: number,
  query: TrackQuery
): Promise<Paginated<ListTrack>> {
  const { page, pageSize } = query;
  const { fields, whereExcept, where, group, expandedGroup, listIds } =
    await trackListing(projectId, query);

  // Facet counts and group summaries depend only on the filter predicates and
  // group spec, so start them alongside page selection under a bounded
  // concurrency cap while the row pipeline runs in parallel.
  const limit = createConcurrencyLimiter();
  const sideQueries = settleAll([
    limit(() => facetCounts(tracks.statusId, tracks, whereExcept("status"))),
    limit(() =>
      facetCounts(tracks.priorityId, tracks, whereExcept("priority"))
    ),
    limit(() =>
      db
        .select({ key: collectionTracks.collectionId, value: count() })
        .from(collectionTracks)
        .innerJoin(tracks, eq(collectionTracks.trackId, tracks.id))
        .where(whereExcept("collection"))
        .groupBy(collectionTracks.collectionId)
    ),
    limit(() =>
      db
        .select({
          key: trackRelations.relationTypeId,
          value: sql<number>`count(distinct ${tracks.id})`,
        })
        .from(trackRelations)
        .innerJoin(
          tracks,
          or(
            eq(trackRelations.fromTrackId, tracks.id),
            eq(trackRelations.toTrackId, tracks.id)
          )
        )
        .where(whereExcept("relation"))
        .groupBy(trackRelations.relationTypeId)
    ),
    limit(() =>
      db
        .select({ value: sql<number>`count(distinct ${tracks.id})` })
        .from(trackRelations)
        .innerJoin(
          tracks,
          or(
            eq(trackRelations.fromTrackId, tracks.id),
            eq(trackRelations.toTrackId, tracks.id)
          )
        )
        .where(whereExcept("relation"))
    ),
    limit(() =>
      db
        .select({ key: entityLabels.labelId, value: count() })
        .from(entityLabels)
        .innerJoin(tracks, eq(entityLabels.entityId, tracks.id))
        .where(and(eq(entityLabels.entityType, "track"), whereExcept("label")))
        .groupBy(entityLabels.labelId)
    ),
    limit(() => artistCounts(whereExcept("artist"))),
    limit(() => facetCounts(tracks.explicit, tracks, whereExcept("explicit"))),
    limit(() => facetCounts(shownKey, tracks, whereExcept("key"))),
    limit(() =>
      db
        .select({
          total: sql<number>`count(distinct ${tracks.id})`,
          withAudio: sql<number>`count(distinct ${trackAudios.trackId})`,
        })
        .from(tracks)
        .leftJoin(trackAudios, eq(trackAudios.trackId, tracks.id))
        .where(whereExcept("hasAudio"))
    ),
    limit(() =>
      facetCounts(trackHasOpenCommentsSql, tracks, whereExcept("openComments"))
    ),
    // Each field facet leaves out its own field's filter itself.
    fields.facets(whereExcept("fields"), limit),
    expandedGroup
      ? limit(() =>
          expandedGroupSummaries(tracks, tracks.id, expandedGroup, where)
        )
      : group
        ? limit(() => groupSummaries(tracks, group, where))
        : Promise.resolve([]),
  ]);

  const rowPipeline = (async () => {
    // The total and the id page read the same `where` but neither needs the
    // other's result, so they go out together.
    const [ids, countRows] = await settleAll([
      listIds({ limit: pageSize, offset: offsetOf(page, pageSize) }),
      db.select({ value: count() }).from(tracks).where(where),
    ]);
    const rowCount = countRows[0]?.value ?? 0;
    // Only the fields the listing itself renders — see `listTrackSchema`. The
    // notes document, the attachments and the audio rows belong to the track
    // page; a page of 50 tracks would carry 50 sets of them for cells that do
    // not exist. Full session rows are fetched per track when its sub-rows are
    // expanded.
    const hydrated = await hydratePage(ids, (ids) =>
      db.query.tracks.findMany({
        where: { id: { in: ids } },
        columns: {
          notes: false,
          notesText: false,
        },
        extras: { hasPlayableAudio: (t) => trackHasPlayableAudio(t.id) },
        with: {
          status: true,
          priority: { columns: priorityLevelColumns },
          collections: { columns: { id: true, title: true, image: true } },
          sessions: {
            columns: {
              id: true,
              name: true,
              trackId: true,
              main: true,
              rootNote: true,
              scale: true,
              tempo: true,
            },
          },
          primaryAudio: {
            columns: {
              version: true,
              durationMs: true,
              lufs: true,
              duplicateOfId: true,
              bpm: true,
              musicalKey: true,
            },
          },
        },
      })
    );
    const hydratedIds = hydrated.map((r) => r.id);
    // A duplicate always names another version of the same track (A7 aligns a
    // track's own other versions against each other), so the table's badge
    // only needs the version number, not a second track lookup.
    const duplicateOfIds = [
      ...new Set(
        hydrated.flatMap((row) =>
          row.primaryAudio?.duplicateOfId != null
            ? [row.primaryAudio.duplicateOfId]
            : []
        )
      ),
    ];
    const duplicateVersionsQuery =
      duplicateOfIds.length > 0
        ? db
            .select({ id: trackAudios.id, version: trackAudios.version })
            .from(trackAudios)
            .where(inArray(trackAudios.id, duplicateOfIds))
        : Promise.resolve([]);
    // A track's number belongs to its membership of one collection, not to the
    // track, so it only exists on a page scoped to a collection.
    const numberRowsQuery =
      query.collection != null && ids.length > 0
        ? db
            .select({
              trackId: collectionTracks.trackId,
              trackNumber: collectionTracks.trackNumber,
            })
            .from(collectionTracks)
            .where(
              and(
                eq(collectionTracks.collectionId, query.collection),
                inArray(collectionTracks.trackId, ids)
              )
            )
        : Promise.resolve([]);

    const hasNotesRowsQuery =
      hydratedIds.length > 0
        ? db
            .select({ id: tracks.id })
            .from(tracks)
            .where(and(inArray(tracks.id, hydratedIds), trackHasNotesSql))
        : Promise.resolve([]);
    const lyricsRowsQuery =
      hydratedIds.length > 0
        ? db
            .select({ trackId: notes.trackId })
            .from(notes)
            .where(inArray(notes.trackId, hydratedIds))
        : Promise.resolve([]);
    const audioCountRowsQuery =
      hydratedIds.length > 0
        ? db
            .select({
              trackId: trackAudios.trackId,
              audioCount: count(),
              latestVersion: max(trackAudios.version),
              lastAudioAt: max(trackAudios.createdAt),
            })
            .from(trackAudios)
            .where(inArray(trackAudios.trackId, hydratedIds))
            .groupBy(trackAudios.trackId)
        : Promise.resolve([]);

    const openCommentsQuery =
      hydratedIds.length > 0
        ? db
            .select({
              id: tracks.id,
              open: openCommentsOnTrack.mapWith(Number),
            })
            .from(tracks)
            .where(inArray(tracks.id, hydratedIds))
        : Promise.resolve([]);

    const [
      labelsByTrack,
      numberRows,
      relationsByTrack,
      duplicateVersionRows,
      saveStats,
      fieldValues,
      hasNotesRows,
      lyricsRows,
      audioCountRows,
      openCommentRows,
    ] = await settleAll([
      getEntityLabelsBatch("track", hydratedIds),
      numberRowsQuery,
      getTrackRelationEdgesBatch(hydratedIds),
      duplicateVersionsQuery,
      trackSaveStats(hydratedIds),
      valuesFor("track", hydratedIds),
      hasNotesRowsQuery,
      lyricsRowsQuery,
      audioCountRowsQuery,
      openCommentsQuery,
    ]);

    const trackNumbers = new Map<number, number | null>(
      numberRows.map((r) => [r.trackId, r.trackNumber])
    );
    const duplicateVersions = new Map<number, number>(
      duplicateVersionRows.map((r) => [r.id, r.version])
    );
    const tracksWithNotes = new Set<number>(hasNotesRows.map((r) => r.id));
    const tracksWithLyrics = new Set<number>(
      lyricsRows.flatMap((r) => (r.trackId != null ? [r.trackId] : []))
    );
    const audioStats = new Map(audioCountRows.map((r) => [r.trackId, r]));
    const openComments = new Map(openCommentRows.map((r) => [r.id, r.open]));
    const rows = hydrated.map(({ primaryAudio, ...row }) => ({
      ...row,
      lufs: primaryAudio?.lufs ?? null,
      primaryVersion: primaryAudio?.version ?? null,
      durationMs: primaryAudio?.durationMs ?? null,
      duplicateOfVersion:
        primaryAudio?.duplicateOfId != null
          ? (duplicateVersions.get(primaryAudio.duplicateOfId) ?? null)
          : null,
      lastSaveAt: saveStats.get(row.id)?.lastSaveAt ?? null,
      saveCount: saveStats.get(row.id)?.saveCount ?? 0,
      lastActivityAt: latestDate(
        row.updatedAt,
        saveStats.get(row.id)?.lastSaveAt,
        audioStats.get(row.id)?.lastAudioAt
      ),
      hasNotes: tracksWithNotes.has(row.id),
      hasLyrics: tracksWithLyrics.has(row.id),
      audioCount: audioStats.get(row.id)?.audioCount ?? 0,
      openComments: openComments.get(row.id) ?? 0,
      latestVersion: audioStats.get(row.id)?.latestVersion ?? null,
      ...deriveTrackMusicMeta(row, row.sessions),
      detectedKey: primaryAudio?.musicalKey ?? null,
      detectedBpm: primaryAudio?.bpm ?? null,
      relations: relationsByTrack.get(row.id) ?? [],
      labels: labelsByTrack.get(row.id) ?? [],
      ...(query.collection != null
        ? { trackNumber: trackNumbers.get(row.id) ?? null }
        : {}),
      fields: fieldValues.get(row.id) ?? {},
    }));
    return { rows, rowCount };
  })();

  const [
    { rows, rowCount },
    [
      status,
      priority,
      collectionRows,
      relationRows,
      anyRelationRows,
      labelRows,
      artistRows,
      explicit,
      key,
      audioRows,
      openComments,
      fieldFacets,
      groups,
    ],
  ] = await settleAll([rowPipeline, sideQueries]);

  const collection: Record<string, number> = {};
  for (const r of collectionRows) collection[String(r.key)] = r.value;

  const relation: Record<string, number> = {};
  for (const r of relationRows) relation[String(r.key)] = Number(r.value);
  const anyRelation = Number(anyRelationRows[0]?.value ?? 0);
  if (anyRelation > 0) relation.any = anyRelation;

  const label: Record<string, number> = {};
  for (const r of labelRows) label[String(r.key)] = Number(r.value);
  const artist: Record<string, number> = {};
  for (const r of artistRows) artist[String(r.key)] = Number(r.value);

  const withAudio = Number(audioRows[0]?.withAudio ?? 0);

  const facets: Facets = {
    status,
    priority,
    collection,
    relation,
    label,
    artist,
    explicit,
    key,
    hasAudio: {
      true: withAudio,
      false: Number(audioRows[0]?.total ?? 0) - withAudio,
    },
    openComments,
    ...fieldFacets,
  };

  return { rows, rowCount, page, pageSize, facets, groups };
}

/** A selection's `relation` filter, ignored unless it is `any` or a type id. */
function relationFilterValue(
  raw: string | number | undefined
): RelationFilter | undefined {
  return relationFilterSchema.safeParse(selectionString(raw)).data;
}

/** A selection's boolean filter, ignored unless it is `true` or `false`. */
function booleanFilterValue(
  raw: string | number | undefined
): boolean | undefined {
  const value = selectionString(raw);
  return value === "true" ? true : value === "false" ? false : undefined;
}

/**
 * An `all: true` selection carries the page's filters, `archived` among them,
 * and an unparseable scope falls back to live tracks. An id list names its
 * rows outright, so it reaches them whether they are archived or not.
 */
function trackSelectionFilters(selection: BulkSelection): TrackFilters {
  if (!("all" in selection)) return { archived: "include" };
  const f = selectionFilters(selection);
  return {
    archived: archivedScopeSchema.safeParse(f.archived).data,
    q: selectionString(f.q),
    status: selectionNumber(f.status),
    priority: selectionIds(f.priority),
    collection: selectionNumber(f.collection),
    relation: relationFilterValue(f.relation),
    label: selectionNumber(f.label),
    artist: selectionString(f.artist),
    explicit: booleanFilterValue(f.explicit),
    key: selectionString(f.key),
    bpm: numberRangeSchema.safeParse(selectionString(f.bpm)).data,
    lufs: numberRangeSchema.safeParse(selectionString(f.lufs)).data,
    releaseDate: dateRangeSchema.safeParse(selectionString(f.releaseDate)).data,
    unlabeled: booleanFilterValue(f.unlabeled),
    uncollected: booleanFilterValue(f.uncollected),
    hasNotes: booleanFilterValue(f.hasNotes),
    hasLyrics: booleanFilterValue(f.hasLyrics),
    hasImage: booleanFilterValue(f.hasImage),
    hasAudio: booleanFilterValue(f.hasAudio),
    openComments: booleanFilterValue(f.openComments),
    hasSessions: booleanFilterValue(f.hasSessions),
  };
}

/** The rows a selection names: its built-in filters and its `cf_<id>` ones. */
async function trackSelectionWhere(
  projectId: number,
  selection: BulkSelection,
  executor: typeof db | Tx = db
): Promise<SQL | undefined> {
  return selectionScope(
    tracks.id,
    selection,
    and(
      tracksWhere(projectId, trackSelectionFilters(selection)),
      await fieldFilterWhere(
        "track",
        projectId,
        selectionFilters(selection),
        executor
      )
    )
  );
}

export async function bulkUpdateTracks(
  projectId: number,
  selection: BulkSelection,
  patch: Partial<NewTrack>,
  actorId: string,
  held?: HeldValues
): Promise<{ updated: number }> {
  const where = and(
    await trackSelectionWhere(projectId, selection),
    held?.where
  );
  const before = await db.select().from(tracks).where(where);
  const beforeById = new Map(before.map((row) => [row.id, row]));

  const updated = await db.update(tracks).set(patch).where(where).returning();

  await recordActivityDiffs(
    updated.map((after) => ({
      projectId,
      entityType: "track" as const,
      entityId: after.id,
      userId: actorId,
      before: beforeById.get(after.id) ?? after,
      after,
    }))
  );

  return { updated: updated.length };
}

/**
 * Archive (or unarchive) the given tracks. Only rows not already in the target
 * state are written, so the answer names exactly the tracks that changed, and
 * `sessionCount` is how many sessions ride along with them.
 */
export async function setTracksArchived(
  ids: number[],
  archived: boolean
): Promise<{ ids: number[]; sessionCount: number }> {
  if (ids.length === 0) return { ids: [], sessionCount: 0 };

  const changed = await db
    .update(tracks)
    .set({ archivedAt: archived ? new Date() : null })
    .where(
      and(
        inArray(tracks.id, ids),
        archived ? isNull(tracks.archivedAt) : isNotNull(tracks.archivedAt)
      )
    )
    .returning({ id: tracks.id });
  const changedIds = changed.map((row) => row.id).sort((a, b) => a - b);
  if (changedIds.length === 0) return { ids: [], sessionCount: 0 };

  const [row] = await db
    .select({ n: count() })
    .from(sessions)
    .where(inArray(sessions.trackId, changedIds));
  return { ids: changedIds, sessionCount: row?.n ?? 0 };
}

export async function selectTrackIds(
  projectId: number,
  selection: BulkSelection,
  executor: typeof db | Tx = db
): Promise<number[]> {
  const where = await trackSelectionWhere(projectId, selection, executor);
  const rows = await executor
    .select({ id: tracks.id })
    .from(tracks)
    .where(where)
    .orderBy(asc(tracks.id));
  return rows.map((row) => row.id);
}

export const trackSummarySchema = trackSchema
  .pick({
    id: true,
    title: true,
    image: true,
    statusId: true,
    updatedAt: true,
    archivedAt: true,
  })
  .extend({
    artists: z.array(z.string()),
    /** Derived the same way the detail routes do. */
    bpm: z.string().nullable(),
    key: z.string().nullable(),
    keyTonic: z.string().nullable(),
    keyScale: z.string().nullable(),
    collectionTitle: z.string().nullable().optional(),
    artwork: artworkSchema.nullable(),
    /** The newest of the track's last save, last edit and last audio version. */
    lastTouchedAt: z.date(),
    /** The newest save of any of the track's sets, null with none. */
    lastSaveAt: z.date().nullable(),
    /** Whether a note is linked as its lyrics; a track takes only one. */
    hasLyrics: z.boolean(),
    /** Whether the track has a version or an audio attachment to play. */
    hasPlayableAudio: z.boolean(),
  });

export type TrackSummary = z.infer<typeof trackSummarySchema>;

/** Every track in a project as the pickers and recents lists read it: live
 *  tracks first, each group by when it was last worked on, newest first. */
export async function getTrackSummaries(
  projectId: number
): Promise<TrackSummary[]> {
  const [unordered, touches] = await Promise.all([
    db.query.tracks.findMany({
      where: { projectId },
      columns: {
        id: true,
        title: true,
        artists: true,
        image: true,
        statusId: true,
        updatedAt: true,
        archivedAt: true,
        tempo: true,
        rootNote: true,
        scale: true,
      },
      // Only the four columns `deriveTrackMusicMeta` reads — the same subset the
      // paginated tracks listing hydrates.
      with: {
        sessions: {
          columns: { main: true, rootNote: true, scale: true, tempo: true },
        },
        // The covers a track without its own falls back to before the project's.
        collections: { columns: { id: true, title: true, image: true } },
      },
      extras: {
        hasLyrics: (t, { sql }) =>
          sql<boolean>`exists (select 1 from ${notes} where ${notes.trackId} = ${t.id})`,
        hasPlayableAudio: (t) => trackHasPlayableAudio(t.id),
      },
    }),
    db
      .select({
        id: tracks.id,
        lastTouchedAt: trackLastActivityAt,
        lastSaveAt: sql<Date | null>`${trackLastSaveAt}`.mapWith(
          saves.fileUpdatedAt
        ),
      })
      .from(tracks)
      .where(eq(tracks.projectId, projectId))
      .orderBy(
        sql`${tracks.archivedAt} is not null`,
        desc(trackLastActivityAt),
        desc(tracks.id)
      ),
  ]);
  const byId = new Map(unordered.map((row) => [row.id, row]));
  const rows = touches.flatMap((touch) => {
    const row = byId.get(touch.id);
    return row ? [{ ...row, ...touch }] : [];
  });

  const artwork = await artworkForTracks(
    rows.map((row) => ({ ...row, projectId }))
  );
  return rows.map((row, i) => ({
    id: row.id,
    title: row.title,
    artists: row.artists,
    image: row.image,
    statusId: row.statusId,
    updatedAt: row.updatedAt,
    archivedAt: row.archivedAt,
    lastTouchedAt: row.lastTouchedAt,
    lastSaveAt: row.lastSaveAt,
    hasLyrics: row.hasLyrics,
    hasPlayableAudio: row.hasPlayableAudio,
    ...deriveTrackMusicMeta(row, row.sessions),
    collectionTitle:
      [...(row.collections ?? [])].sort((a, b) => a.id - b.id)[0]?.title ??
      null,
    artwork: artwork[i] ?? null,
  }));
}

export const quietTrackSchema = trackSchema
  .pick({ id: true, title: true })
  .extend({
    artists: z.array(z.string()),
    artwork: artworkSchema.nullable(),
    status: statusSchema
      .pick({ name: true, colourHex: true, percentage: true })
      .nullable(),
    /** See `trackLastTouchedAt`. */
    lastTouchedAt: z.date(),
    /** Whether the track has a version or an audio attachment to play. */
    hasPlayableAudio: z.boolean(),
  });

export type QuietTrack = z.infer<typeof quietTrackSchema>;

/**
 * The live, unfinished tracks of a project nobody has touched since `before`,
 * oldest touch first. `total` counts every such track, not just the `limit`
 * returned. A track with no status is not done.
 */
export async function getQuietTracks(
  projectId: number,
  opts: { before: Date; limit: number }
): Promise<{ tracks: QuietTrack[]; total: number }> {
  const rows = await db
    .select({
      id: tracks.id,
      title: tracks.title,
      artists: tracks.artists,
      image: tracks.image,
      projectId: tracks.projectId,
      statusId: tracks.statusId,
      statusName: statuses.name,
      statusColourHex: statuses.colourHex,
      statusPercentage: statuses.percentage,
      lastTouchedAt: trackLastTouchedAt,
      hasPlayableAudio: trackHasPlayableAudio(tracks.id),
      total: sql<number>`count(*) over ()`.mapWith(Number),
    })
    .from(tracks)
    .leftJoin(statuses, eq(statuses.id, tracks.statusId))
    .where(
      and(
        eq(tracks.projectId, projectId),
        isNull(tracks.archivedAt),
        sql`coalesce(${statuses.percentage}, 0) < 100`,
        // A raw expression has no column encoder, so bind `before` through one:
        // a bare Date goes out as local time and moves the cutoff by the zone.
        lt(trackLastTouchedAt, sql.param(opts.before, tracks.updatedAt))
      )
    )
    .orderBy(sql`${trackLastTouchedAt} asc`, tracks.id)
    .limit(opts.limit);

  const withCollections = await db.query.tracks.findMany({
    where: { id: { in: rows.map((row) => row.id) } },
    columns: { id: true },
    with: { collections: { columns: { id: true, image: true } } },
  });
  const collectionsById = new Map(
    withCollections.map((row) => [row.id, row.collections])
  );
  const artwork = await artworkForTracks(
    rows.map((row) => ({
      image: row.image,
      projectId: row.projectId,
      collections: collectionsById.get(row.id),
    }))
  );

  return {
    tracks: rows.map((row, i) => ({
      id: row.id,
      title: row.title,
      artists: row.artists,
      artwork: artwork[i] ?? null,
      // The three status columns are null together, when the track has none.
      status:
        row.statusName === null ||
        row.statusColourHex === null ||
        row.statusPercentage === null
          ? null
          : {
              name: row.statusName,
              colourHex: row.statusColourHex,
              percentage: row.statusPercentage,
            },
      lastTouchedAt: row.lastTouchedAt,
      hasPlayableAudio: row.hasPlayableAudio,
    })),
    total: rows[0]?.total ?? 0,
  };
}
