import {
  and,
  asc,
  count,
  desc,
  eq,
  getColumns,
  inArray,
  isNotNull,
  isNull,
  lt,
  type SQL,
  sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { positiveInt4 } from "../../lib/http.js";
import {
  VERSIONS_TO_PLAY,
  type VersionToPlay,
} from "@workspace/settings/groups/playback";
import { db, type Tx, withTrash } from "../../db/index.js";
import {
  recordActivity,
  recordActivityDiffs,
} from "../../db/queries/activity.js";
import {
  artworkForCollection,
  artworkForProjectRows,
  artworkForTracks,
  artworkSchema,
  withArtwork,
} from "../../db/queries/artwork.js";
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
import {
  getEntityLabels,
  getEntityLabelsBatch,
  linkLabelsInProject,
} from "../../db/queries/labels.js";
import { cleanupDeletedEntities } from "../../db/queries/polymorphic-cleanup.js";
import { isUniqueViolation } from "../../db/unique-violation.js";
import {
  type ArchivedScope,
  archivedScopeSchema,
  type BulkSelection,
  createConcurrencyLimiter,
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
  selectionScope,
  selectionString,
  settleAll,
  sortTerm,
  statusFilterSql,
  selectionStatuses,
  type TableJoin,
  withJoins,
} from "../../db/queries/pagination.js";
import {
  type DefaultableLevel,
  priorityLevelColumns,
  withDefaultLevel,
} from "../../db/queries/priority-levels.js";
import {
  latestDate,
  trackLastActivityAt,
  trackLastSaveAt,
} from "../../db/queries/saves.js";
import { columnsFilterQuery } from "../../db/queries/search-match.js";
import { projectPolicy } from "../../db/queries/project-policy.js";
import {
  collectionHasPlayableAudio,
  trackHasPlayableAudio,
} from "../../db/queries/playable.js";
import {
  getPlayableAudios,
  playableAudioSchema,
} from "../../db/queries/track-audios.js";
import {
  assets,
  assetSchema,
  attachedAssetSchema,
  attachmentsWithUploadedBy,
} from "../../db/schema/assets.js";
import {
  type Collection,
  collections,
  collectionSchema,
  collectionTracks,
  collectionTrackSchema,
  type NewCollection,
} from "../../db/schema/collections.js";
import { commentSchema } from "../../db/schema/comments.js";
import { labelSchema } from "../../db/schema/labels.js";
import {
  priorityLevels,
  priorityLevelSchema,
} from "../../db/schema/priority-levels.js";
import { statuses, statusSchema } from "../../db/schema/statuses.js";
import { trackAudios, tracks, trackSchema } from "../../db/schema/tracks.js";
import { trash } from "../../db/schema/trash.js";
import { collectionFilterSchema } from "./filters.js";

/** A track as a collection's tracklist carries it, without its documents. */
const tracklistTrackSchema = trackSchema.omit({
  notes: true,
  notesText: true,
});

const getCollectionSchema = withFieldValues(
  collectionSchema.extend({
    attachments: z.array(attachedAssetSchema),
    status: statusSchema,
    priority: priorityLevelSchema,
    tracks: z.array(tracklistTrackSchema),
    comments: z.array(commentSchema),
    labels: z.array(labelSchema),
    /** Whether any track in the collection has a version to play. */
    hasPlayableAudio: z.boolean(),
  })
);

/**
 * A track as a listed collection draws it in its sub-rows: a link, a cover, a
 * status and a priority badge.
 */
const listCollectionTrackSchema = trackSchema
  .pick({ id: true, title: true, image: true })
  .extend({
    status: statusSchema.nullable(),
    priority: priorityLevelSchema,
    /** Whether the track has a version or an audio attachment to play. */
    hasPlayableAudio: z.boolean(),
  });

/**
 * A collection as a listing returns it. The notes document, the comment
 * threads and the attachments belong to the collection page; a listing shows
 * none of them and would carry one set per row.
 */
export const listCollectionSchema = withFieldValues(
  collectionSchema.omit({ notes: true, notesText: true }).extend({
    status: statusSchema.nullable(),
    priority: priorityLevelSchema,
    tracks: z.array(listCollectionTrackSchema),
    labels: z.array(labelSchema),
    /** Whether any track in the collection has a version to play. */
    hasPlayableAudio: z.boolean(),
    /** How many of the collection's tracks have a finished status. */
    finishedTrackCount: z.number(),
    /** The newest save across the collection's tracks, null with none. */
    lastSaveAt: z.date().nullable(),
    /** The newest edit, save or audio version of the collection or a track in it. */
    lastActivityAt: z.date(),
  })
);

export type ListCollection = z.infer<typeof listCollectionSchema>;

/** A collection with everything its page reads. */
export const collectionDetailSchema = withArtwork(getCollectionSchema);

export type CollectionDetail = z.infer<typeof collectionDetailSchema>;

export async function getCollection(
  collectionId: number
): Promise<CollectionDetail> {
  const result = await db.query.collections.findFirst({
    where: {
      id: collectionId,
    },
    extras: { hasPlayableAudio: (c) => collectionHasPlayableAudio(c.id) },
    with: {
      attachments: attachmentsWithUploadedBy,
      status: true,
      priority: { columns: priorityLevelColumns },
      // A collection renders a tracklist, never a track's documents, so the
      // notes body stays out of the payload.
      tracks: {
        columns: {
          notes: false,
          notesText: false,
        },
      },
      comments: { columns: { sharelinkId: false } },
    },
  });

  if (!result) {
    throw new HTTPException(404, { message: "Collection not found" });
  }

  const [labels, artwork, fields] = await Promise.all([
    getEntityLabels("collection", collectionId),
    artworkForCollection(result),
    fieldBagOf("collection", collectionId),
  ]);

  return {
    ...result,
    labels,
    artwork,
    fields,
  };
}

export const tracksInCollectionSchema = z.array(
  z.object({
    id: z.number(),
    title: z.string(),
    artists: z.array(z.string()),
    archivedAt: z.date().nullable(),
    trackNumber: z.number().nullable(),
    primaryAudio: assetSchema.nullable(),
    status: statusSchema.nullable(),
  })
);

export type TrackInCollection = z.infer<
  typeof tracksInCollectionSchema
>[number];

export async function getTracksInCollection(
  collectionId: number
): Promise<TrackInCollection[]> {
  return db
    .select({
      id: tracks.id,
      title: tracks.title,
      artists: tracks.artists,
      archivedAt: tracks.archivedAt,
      trackNumber: collectionTracks.trackNumber,
      primaryAudio: {
        ...getColumns(assets),
      },
      status: {
        ...getColumns(statuses),
      },
    })
    .from(tracks)
    .leftJoin(collectionTracks, eq(tracks.id, collectionTracks.trackId))
    .leftJoin(collections, eq(collections.id, collectionTracks.collectionId))
    .leftJoin(
      trackAudios,
      and(eq(tracks.id, trackAudios.trackId), eq(trackAudios.isPrimary, true))
    )
    .leftJoin(assets, eq(trackAudios.assetId, assets.id))
    .leftJoin(statuses, eq(tracks.statusId, statuses.id))
    .where(and(eq(collections.id, collectionId)))
    .orderBy(sql`${collectionTracks.trackNumber} NULLS LAST`, tracks.id);
}
export const collectionPrimaryAudiosSchema = z.array(
  playableAudioSchema.extend({ trackNumber: z.number().nullable() })
);

export const collectionPrimaryAudiosQuerySchema = z.object({
  version: z.enum(VERSIONS_TO_PLAY).default("primary"),
});

export type CollectionPrimaryAudio = z.infer<
  typeof collectionPrimaryAudiosSchema
>[number];

/**
 * One audio asset per track in the collection, ordered by track number
 * (unnumbered tracks last): the version `version` picks, where `"primary"`
 * falls back to the highest-numbered version for a track with no primary.
 * Tracks with no audio are omitted — the caller queues exactly what comes
 * back.
 */
export async function getCollectionPrimaryAudios(
  collectionId: number,
  version: VersionToPlay
): Promise<CollectionPrimaryAudio[]> {
  const members = await db
    .select({
      trackId: collectionTracks.trackId,
      trackNumber: collectionTracks.trackNumber,
    })
    .from(collectionTracks)
    .where(eq(collectionTracks.collectionId, collectionId))
    .orderBy(
      sql`${collectionTracks.trackNumber} NULLS LAST`,
      collectionTracks.trackId
    );
  const numbers = new Map(members.map((m) => [m.trackId, m.trackNumber]));
  const audios = await getPlayableAudios(
    members.map((m) => m.trackId),
    version
  );
  return audios.map((audio) => ({
    ...audio,
    trackNumber: numbers.get(audio.trackId) ?? null,
  }));
}

type Executor = typeof db | Tx;

/** The project a collection belongs to; a collection that is not there 404s. */
async function collectionProjectId(
  exec: Executor,
  collectionId: number
): Promise<number> {
  const [row] = await exec
    .select({ projectId: collections.projectId })
    .from(collections)
    .where(eq(collections.id, collectionId));
  if (!row) throw new HTTPException(404, { message: "Collection not found" });
  return row.projectId;
}

/**
 * Track titles in track-number order (unnumbered last), from a set of
 * memberships already read. Kept apart from the query that reads those
 * memberships so a caller inside a transaction that already holds them (a
 * renumbering) does not read `collection_tracks` a second time.
 */
async function orderedTitles(
  exec: Executor,
  memberships: Membership[]
): Promise<string[]> {
  if (memberships.length === 0) return [];
  const rows = await exec
    .select({ id: tracks.id, title: tracks.title })
    .from(tracks)
    .where(
      inArray(
        tracks.id,
        memberships.map((m) => m.trackId)
      )
    );
  const titleById = new Map(rows.map((r) => [r.id, r.title]));

  return inRunningOrder(memberships).map((m) => titleById.get(m.trackId) ?? "");
}

type Membership = { trackId: number; trackNumber: number | null };

/** Memberships as a tracklist lists them: by number, the unnumbered last by id. */
function inRunningOrder(memberships: Membership[]): Membership[] {
  return [...memberships].sort((a, b) => {
    if (a.trackNumber === b.trackNumber) return a.trackId - b.trackId;
    if (a.trackNumber == null) return 1;
    if (b.trackNumber == null) return -1;
    return a.trackNumber - b.trackNumber;
  });
}

/**
 * The numbering that puts `added` at the end of a tracklist, in the order
 * given. Members that have no number yet are listed after the numbered ones,
 * so they are numbered too, or a track added last would list above them.
 */
function appendedNumbers(
  memberships: Membership[],
  added: number[]
): Map<number, number> {
  let last = Math.max(0, ...memberships.map((m) => m.trackNumber ?? 0));
  const numbers = new Map<number, number>();
  for (const { trackId, trackNumber } of inRunningOrder(memberships)) {
    numbers.set(trackId, trackNumber ?? ++last);
  }
  for (const trackId of added) numbers.set(trackId, ++last);
  return numbers;
}

/**
 * Locks the collection row (`FOR NO KEY UPDATE`) and its current tracklist
 * memberships (`FOR UPDATE`), returning the project id and locked memberships.
 * Holding the collection row serializes concurrent inserts even when the
 * collection is empty, in the same `collections -> collection_tracks` order
 * used by cross-project moves.
 */
async function lockCollectionTracklist(tx: Tx, collectionId: number) {
  const [row] = await tx
    .select({ projectId: collections.projectId })
    .from(collections)
    .where(eq(collections.id, collectionId))
    .for("no key update");
  if (!row) throw new HTTPException(404, { message: "Collection not found" });
  const memberships = await lockTrackNumbers(tx, collectionId);
  return { projectId: row.projectId, memberships };
}

/**
 * Adds one track to a collection: at `trackNumber` when given, else at the end
 * of the tracklist with the next number.
 */
export async function addTrackToCollection(
  trackId: number,
  collectionId: number,
  actorId: string,
  trackNumber?: number
): Promise<typeof collectionTracks.$inferSelect> {
  const { projectId, before, after, result } = await db.transaction(
    async (tx) => {
      const { projectId, memberships } = await lockCollectionTracklist(
        tx,
        collectionId
      );

      if (memberships.some((m) => m.trackId === trackId)) {
        throw new HTTPException(409, {
          message: "That track is already in this collection",
        });
      }
      if (
        trackNumber != null &&
        memberships.some((m) => m.trackNumber === trackNumber)
      ) {
        throw new HTTPException(409, {
          message: `Track number ${trackNumber} is already taken in this collection`,
        });
      }

      const before = await orderedTitles(tx, memberships);

      let result: typeof collectionTracks.$inferSelect | undefined;
      try {
        [result] = await tx
          .insert(collectionTracks)
          .values({
            trackId,
            collectionId,
            trackNumber: trackNumber ?? null,
          })
          .returning();
      } catch (err) {
        if (isUniqueViolation(err, "dedupe_track_numbers")) {
          throw new HTTPException(409, {
            message: `Track number ${trackNumber} is already taken in this collection`,
          });
        }
        if (isUniqueViolation(err)) {
          throw new HTTPException(409, {
            message: "That track is already in this collection",
          });
        }
        throw err;
      }

      if (!result) {
        throw new HTTPException(409, {
          message: "That track is already in this collection",
        });
      }

      if (trackNumber != null) {
        const after = await orderedTitles(tx, [...memberships, result]);
        return { projectId, before, after, result };
      }

      const rows = await applyTrackNumbers(
        tx,
        collectionId,
        appendedNumbers(memberships, [trackId])
      );
      return {
        projectId,
        before,
        after: await orderedTitles(tx, rows),
        result: rows.find((row) => row.trackId === trackId) ?? result,
      };
    }
  );

  await recordActivity({
    projectId,
    entityType: "collection",
    entityId: collectionId,
    userId: actorId,
    action: "updated",
    before: { tracks: before },
    after: { tracks: after },
  });
  return result;
}

/** Body of `POST /collections/:id/tracks/bulk`. */
export const addTracksToCollectionSchema = z.object({
  trackIds: z.array(positiveInt4),
});

export const addedCountSchema = z.object({ added: z.number() });

/**
 * Add many tracks to a collection at once. Existing memberships are left as-is
 * (`onConflictDoNothing`); new rows are numbered after the current last track
 * in `trackIds` order. Returns how many memberships were created.
 */
export async function bulkAddTracksToCollection(
  collectionId: number,
  trackIds: number[],
  actorId: string
): Promise<{ added: number }> {
  if (trackIds.length === 0) return { added: 0 };

  const { projectId, before, after, added } = await db.transaction(
    async (tx) => {
      const { projectId, memberships } = await lockCollectionTracklist(
        tx,
        collectionId
      );
      const before = await orderedTitles(tx, memberships);

      const inserted = await tx
        .insert(collectionTracks)
        .values(trackIds.map((trackId) => ({ collectionId, trackId })))
        .onConflictDoNothing()
        .returning({ trackId: collectionTracks.trackId });
      if (inserted.length === 0) {
        return { projectId, before, after: before, added: 0 };
      }

      const insertedIds = new Set(inserted.map((row) => row.trackId));
      const rows = await applyTrackNumbers(
        tx,
        collectionId,
        appendedNumbers(
          memberships,
          [...new Set(trackIds)].filter((id) => insertedIds.has(id))
        )
      );
      return {
        projectId,
        before,
        after: await orderedTitles(tx, rows),
        added: inserted.length,
      };
    }
  );

  if (added > 0) {
    await recordActivity({
      projectId,
      entityType: "collection",
      entityId: collectionId,
      userId: actorId,
      action: "updated",
      before: { tracks: before },
      after: { tracks: after },
    });
  }
  return { added };
}

/** Body of `DELETE /collections/:id/tracks/bulk`. */
export const removeTracksFromCollectionSchema = z.object({
  trackIds: z.array(positiveInt4).min(1),
});

export const removedTracksSchema = z.object({
  /** The memberships that were removed, as they stood. */
  removed: z.array(collectionTrackSchema),
  /** Every member's id in running order before the removal; sent back as an
   *  order, it undoes it. */
  previousOrder: z.array(z.number()),
});

/**
 * Takes tracks out of a collection; the tracks themselves stay in the project.
 * Every later number moves down to close the gap, so the running order has no
 * holes the removal made. Ids that are not members are ignored.
 */
export async function removeTracksFromCollection(
  collectionId: number,
  trackIds: number[],
  actorId: string
): Promise<z.infer<typeof removedTracksSchema>> {
  const { projectId, before, after, removed, previousOrder } =
    await db.transaction(async (tx) => {
      const { projectId, memberships } = await lockCollectionTracklist(
        tx,
        collectionId
      );
      const before = await orderedTitles(tx, memberships);
      const previousOrder = inRunningOrder(memberships).map((m) => m.trackId);

      const removed = await tx
        .delete(collectionTracks)
        .where(
          and(
            eq(collectionTracks.collectionId, collectionId),
            inArray(collectionTracks.trackId, trackIds)
          )
        )
        .returning();
      if (removed.length === 0) {
        return { projectId, before, after: before, removed, previousOrder };
      }

      const removedIds = new Set(removed.map((row) => row.trackId));
      const removedNumbers = removed.flatMap((row) => row.trackNumber ?? []);
      const rows = await applyTrackNumbers(
        tx,
        collectionId,
        new Map(
          memberships
            .filter((m) => !removedIds.has(m.trackId))
            .map(({ trackId, trackNumber }) => [
              trackId,
              trackNumber == null
                ? null
                : trackNumber -
                  removedNumbers.filter((n) => n < trackNumber).length,
            ])
        )
      );
      return {
        projectId,
        before,
        after: await orderedTitles(tx, rows),
        removed,
        previousOrder,
      };
    });

  if (removed.length > 0) {
    await recordActivity({
      projectId,
      entityType: "collection",
      entityId: collectionId,
      userId: actorId,
      action: "updated",
      before: { tracks: before },
      after: { tracks: after },
    });
  }
  return { removed, previousOrder };
}

/** Takes one track out of a collection; 404s when it is not a member. */
export async function removeTrackFromCollection(
  collectionId: number,
  trackId: number,
  actorId: string
): Promise<typeof collectionTracks.$inferSelect> {
  const {
    removed: [result],
  } = await removeTracksFromCollection(collectionId, [trackId], actorId);
  if (!result) {
    throw new HTTPException(404, { message: "Track not found in collection" });
  }
  return result;
}

/**
 * Creates a collection. A body that leaves out its status gets the project's
 * default one if the project can still use it (its first status if not),
 * one that leaves out its priority gets the project's default level, and the
 * new collection carries the project's default labels it still has, linked in
 * the same transaction as the row.
 */
export async function createCollection(
  collection: DefaultableLevel<NewCollection>,
  existingTx?: Tx
): Promise<Collection> {
  const { defaults } = await projectPolicy(collection.projectId);
  const statusId =
    collection.statusId === undefined
      ? await defaultStatusId(
          collection.projectId,
          defaults.collectionStatusId,
          existingTx
        )
      : collection.statusId;

  const run = async (tx: Tx) => {
    const [result] = await tx
      .insert(collections)
      .values(await withDefaultLevel({ ...collection, statusId }, tx))
      .onConflictDoNothing()
      .returning();

    if (!result)
      throw new HTTPException(400, { message: "Collection already exists" });

    await linkLabelsInProject(
      tx,
      result.projectId,
      "collection",
      result.id,
      defaults.labelIds
    );
    return result;
  };

  return existingTx ? run(existingTx) : db.transaction(run);
}

/**
 * Copies a collection: see `EntityModule.duplicate`. The copy holds the same
 * tracks under the same numbers.
 */
export async function duplicateCollection(
  id: number,
  tx: Tx,
  title?: string
): Promise<Collection> {
  const [original] = await tx
    .select()
    .from(collections)
    .where(eq(collections.id, id));
  if (!original)
    throw new HTTPException(404, { message: "Collection not found" });

  const { projectId } = original;
  const [copy] = await tx
    .insert(collections)
    .values({
      projectId,
      title:
        title ?? (await copyTitle(tx, collections, projectId, original.title)),
      priorityId: original.priorityId,
      statusId: original.statusId,
      notes: original.notes,
      image: original.image,
    })
    .returning();
  if (!copy) throw new Error("Failed to copy collection");

  const members = await tx
    .select()
    .from(collectionTracks)
    .where(eq(collectionTracks.collectionId, id));
  if (members.length > 0) {
    await tx
      .insert(collectionTracks)
      .values(members.map((row) => ({ ...row, collectionId: copy.id })));
  }
  await copyLabelsAndFields(tx, "collection", projectId, id, copy.id);
  return copy;
}

/**
 * Deletes a collection in the trash for good; one that is not there, or has
 * not been since before `trashedBefore`, is a 404 and is left alone. Its
 * entry is locked first, so a restore either comes before and keeps the
 * collection or finds it gone.
 */
export async function purgeCollection(
  collectionId: number,
  trashedBefore?: Date
): Promise<Collection> {
  return withTrash(async (tx) => {
    const [entry] = await tx
      .select({ id: trash.id })
      .from(trash)
      .where(
        and(
          eq(trash.collectionId, collectionId),
          trashedBefore && lt(trash.trashedAt, trashedBefore)
        )
      )
      .for("update");
    if (!entry)
      throw new HTTPException(404, { message: "Collection not found" });

    await cleanupDeletedEntities(tx, "collection", collectionId);
    const [result] = await tx
      .delete(collections)
      .where(eq(collections.id, collectionId))
      .returning();

    if (!result)
      throw new HTTPException(404, { message: "Collection not found" });

    return result;
  });
}

/** The bare collection row, no relations — for diffing before an update. */
export async function getCollectionRow(
  collectionId: number,
  executor: Pick<typeof db, "select"> = db
): Promise<Collection | undefined> {
  const [row] = await executor
    .select()
    .from(collections)
    .where(eq(collections.id, collectionId));
  return row;
}

export async function updateCollection(
  collectionId: number,
  collection: Partial<NewCollection>,
  executor: Pick<typeof db, "update"> = db
): Promise<Collection> {
  const [result] = await executor
    .update(collections)
    .set(collection)
    .where(eq(collections.id, collectionId))
    .returning();

  if (!result)
    throw new HTTPException(404, { message: "Collection not found" });

  return result;
}

export async function updateCollectionStatus(
  collectionId: number,
  status: { statusId: number }
): Promise<Collection> {
  return updateCollection(collectionId, status);
}

/**
 * Reads every membership's number with `FOR UPDATE`. Two concurrent
 * renumberings of one collection would otherwise both read the pre-change
 * numbering under `READ COMMITTED` and interleave into an order neither
 * caller asked for; the lock makes the second re-read after the first commits.
 */
function lockTrackNumbers(tx: Tx, collectionId: number) {
  return tx
    .select({
      trackId: collectionTracks.trackId,
      trackNumber: collectionTracks.trackNumber,
    })
    .from(collectionTracks)
    .where(eq(collectionTracks.collectionId, collectionId))
    .for("update");
}

/**
 * Writes a collection's whole numbering in two statements.
 * `dedupe_track_numbers` is not deferrable, so every number is cleared before
 * the new set is written; the assignment is one `UPDATE ... FROM (VALUES ...)`
 * rather than one statement per membership.
 */
async function applyTrackNumbers(
  tx: Tx,
  collectionId: number,
  numbers: Map<number, number | null>
) {
  await tx
    .update(collectionTracks)
    .set({ trackNumber: null })
    .where(eq(collectionTracks.collectionId, collectionId));

  const pairs = [...numbers].filter(
    (pair): pair is [number, number] => pair[1] != null
  );
  if (pairs.length > 0) {
    await tx.execute(sql`
      update ${collectionTracks} as ct
      set track_number = v.track_number
      from (values ${sql.join(
        pairs.map(([trackId, n]) => sql`(${trackId}::int, ${n}::int)`),
        sql`, `
      )}) as v(track_id, track_number)
      where ct.collection_id = ${collectionId} and ct.track_id = v.track_id
    `);
  }

  return tx
    .select()
    .from(collectionTracks)
    .where(eq(collectionTracks.collectionId, collectionId));
}

/**
 * Puts a restored track back in a running order at the number it held, moving
 * what has taken that number since, and everything after it, up by one. False
 * when the collection is gone or in another project.
 */
export async function placeTrackInCollection(
  tx: Tx,
  projectId: number,
  collectionId: number,
  trackId: number,
  trackNumber: number | null
): Promise<boolean> {
  const [collection] = await tx
    .select({ projectId: collections.projectId })
    .from(collections)
    .where(eq(collections.id, collectionId))
    .for("no key update");
  if (collection?.projectId !== projectId) return false;

  const members = await lockTrackNumbers(tx, collectionId);
  if (
    trackNumber != null &&
    members.some((member) => member.trackNumber === trackNumber)
  ) {
    await applyTrackNumbers(
      tx,
      collectionId,
      new Map(
        members.map((member) => [
          member.trackId,
          member.trackNumber != null && member.trackNumber >= trackNumber
            ? member.trackNumber + 1
            : member.trackNumber,
        ])
      )
    );
  }
  await tx
    .insert(collectionTracks)
    .values({ collectionId, trackId, trackNumber })
    .onConflictDoNothing();
  return true;
}

/** Body of `PATCH /collections/:id/tracks/:trackId/number`. */
export const trackNumberSchema = z.object({ trackNumber: positiveInt4 });

/**
 * Update a single track's number in a collection.
 * If the new number conflicts with another track, swap them; a track that had
 * no number to swap is inserted there and the later ones move up by one.
 */
export async function updateTrackNumberInCollection(
  collectionId: number,
  trackId: number,
  newNumber: number,
  actorId: string
): Promise<(typeof collectionTracks.$inferSelect)[]> {
  const { before, after, rows } = await db.transaction(async (tx) => {
    const current = await lockTrackNumbers(tx, collectionId);

    const target = current.find((r) => r.trackId === trackId);
    if (!target)
      throw new HTTPException(404, {
        message: "Track not found in collection",
      });

    const conflict = current.find(
      (r) => r.trackId !== trackId && r.trackNumber === newNumber
    );

    const numbers = new Map<number, number | null>(
      current.map((r) => [r.trackId, r.trackNumber])
    );
    numbers.set(trackId, newNumber);
    if (conflict && target.trackNumber != null) {
      numbers.set(conflict.trackId, target.trackNumber);
    } else if (conflict) {
      for (const { trackId: id, trackNumber } of current) {
        if (trackNumber != null && trackNumber >= newNumber) {
          numbers.set(id, trackNumber + 1);
        }
      }
    }

    // Read both orderings inside the transaction the write already opened,
    // off the memberships it already locked, rather than a fresh
    // `collection_tracks` read that could see a third renumbering land
    // in between.
    const rows = await applyTrackNumbers(tx, collectionId, numbers);
    return {
      before: await orderedTitles(tx, current),
      after: await orderedTitles(tx, rows),
      rows,
    };
  });

  await recordActivity({
    projectId: await collectionProjectId(db, collectionId),
    entityType: "collection",
    entityId: collectionId,
    userId: actorId,
    action: "updated",
    before: { trackOrder: before },
    after: { trackOrder: after },
  });

  return rows;
}

/**
 * Body of `PUT /collections/:id/tracks/order` and of `set_collection_order`:
 * ordered list of track ids to number `1..N`.
 */
export const setCollectionOrderSchema = z.object({
  trackIds: z.array(z.number().int()),
});

const collectionOrderTrackSchema = z.object({
  trackId: z.number(),
  title: z.string(),
  trackNumber: z.number().nullable(),
});

export const collectionOrderResultSchema = z.object({
  collectionId: z.number(),
  count: z.number(),
  tracks: z.array(collectionOrderTrackSchema),
});

/**
 * Atomically adds any missing tracks to a collection and assigns
 * `trackNumber = 1..N` in exact `trackIds` order. Any other tracks already in
 * the collection remain members with `trackNumber = null`. Rejects duplicate
 * track ids with 400.
 */
export async function setCollectionOrder(
  collectionId: number,
  trackIds: number[],
  actorId: string
): Promise<z.infer<typeof collectionOrderResultSchema>> {
  if (new Set(trackIds).size !== trackIds.length) {
    throw new HTTPException(400, {
      message: "Duplicate track IDs in trackIds",
    });
  }

  const { projectId, before, after, addedAny, ordered } = await db.transaction(
    async (tx) => {
      const [col] = await tx
        .select({ projectId: collections.projectId })
        .from(collections)
        .where(eq(collections.id, collectionId))
        .for("update");
      if (!col) {
        throw new HTTPException(404, { message: "Collection not found" });
      }

      const current = await lockTrackNumbers(tx, collectionId);
      const before = await orderedTitles(tx, current);

      const existingIds = new Set(current.map((r) => r.trackId));
      const missing = trackIds.filter((id) => !existingIds.has(id));
      if (missing.length > 0) {
        await tx
          .insert(collectionTracks)
          .values(missing.map((trackId) => ({ collectionId, trackId })))
          .onConflictDoNothing();
      }

      const numbers = new Map<number, number | null>(
        trackIds.map((trackId, index) => [trackId, index + 1])
      );
      await applyTrackNumbers(tx, collectionId, numbers);

      const ordered = await tx
        .select({
          trackId: tracks.id,
          title: tracks.title,
          trackNumber: collectionTracks.trackNumber,
        })
        .from(collectionTracks)
        .innerJoin(tracks, eq(tracks.id, collectionTracks.trackId))
        .where(eq(collectionTracks.collectionId, collectionId))
        .orderBy(sql`${collectionTracks.trackNumber} NULLS LAST`, tracks.id);

      return {
        projectId: col.projectId,
        before,
        after: ordered.map((r) => r.title),
        addedAny: missing.length > 0,
        ordered,
      };
    }
  );

  await recordActivity({
    projectId,
    entityType: "collection",
    entityId: collectionId,
    userId: actorId,
    action: "updated",
    before: addedAny
      ? { tracks: before, trackOrder: before }
      : { trackOrder: before },
    after: addedAny
      ? { tracks: after, trackOrder: after }
      : { trackOrder: after },
  });

  return {
    collectionId,
    count: ordered.length,
    tracks: ordered,
  };
}

export const collectionTrackSummarySchema = z.array(
  z.object({
    id: z.number(),
    title: z.string(),
    trackNumber: z.number().nullable(),
    image: z.string().nullable(),
    archivedAt: z.date().nullable(),
    artwork: artworkSchema.nullable(),
    /** Whether the track has a version or an audio attachment to play. */
    hasPlayableAudio: z.boolean(),
  })
);

export type CollectionTrackSummary = z.infer<
  typeof collectionTrackSummarySchema
>[number];

/**
 * The track titles the sidebar shows under a collection, and nothing more.
 * `getTracksInCollection` carries each track's primary audio and status, which
 * a list of links does not read.
 *
 * A track without a cover of its own falls back to this collection's, not to
 * the lowest-id collection it is on as everywhere else: nested under this one,
 * it reads as part of it.
 */
export async function getCollectionTrackSummaries(
  collectionId: number
): Promise<CollectionTrackSummary[]> {
  const rows = await db
    .select({
      id: tracks.id,
      title: tracks.title,
      trackNumber: collectionTracks.trackNumber,
      image: tracks.image,
      archivedAt: tracks.archivedAt,
      projectId: tracks.projectId,
      collectionImage: collections.image,
      hasPlayableAudio: trackHasPlayableAudio(tracks.id),
    })
    .from(collectionTracks)
    .innerJoin(tracks, eq(tracks.id, collectionTracks.trackId))
    .innerJoin(collections, eq(collections.id, collectionTracks.collectionId))
    .where(eq(collectionTracks.collectionId, collectionId))
    .orderBy(sql`${collectionTracks.trackNumber} NULLS LAST`, tracks.id);

  const artwork = await artworkForTracks(
    rows.map((row) => ({
      image: row.image,
      projectId: row.projectId,
      collections: [{ id: collectionId, image: row.collectionImage }],
    }))
  );
  return rows.map((row, i) => ({
    id: row.id,
    title: row.title,
    trackNumber: row.trackNumber,
    image: row.image,
    archivedAt: row.archivedAt,
    artwork: artwork[i] ?? null,
    hasPlayableAudio: row.hasPlayableAudio,
  }));
}

/*
 * The project-scoped collection listing: sort keys, groupings, filters, the
 * paginated page, the bulk writes and the summary list.
 */

/**
 * `value` over the tracks of the collection a row lists. A correlated
 * subquery, so it neither multiplies the row nor needs a grouping.
 */
const overMemberTracks = (value: SQL) =>
  sql`(select ${value} from ${collectionTracks} join ${tracks} on ${tracks.id} = ${collectionTracks.trackId} left join ${statuses} as ${memberStatus} on ${memberStatus.id} = ${tracks.statusId} where ${collectionTracks.collectionId} = ${collections.id})`;

/** A member track's status, apart from the collection's own that `statusJoin` reads. */
const memberStatus = alias(statuses, "member_status");
const finishedTracks = sql<number>`count(*) filter (where ${memberStatus.percentage} >= 100)`;

/** When a collection was last worked on: its own last edit, or a member track's last activity. */
const collectionLastActivityAt = sql`greatest(${collections.updatedAt}, ${overMemberTracks(sql`max(${trackLastActivityAt})`)})`;

export const collectionSortColumns = {
  id: collections.id,
  title: collections.title,
  priority: priorityLevels.rank,
  upc: collections.upc,
  releaseDate: collections.releaseDate,
  status: statuses.rank,
  trackCount: overMemberTracks(sql`count(*)`),
  finishedTrackCount: overMemberTracks(finishedTracks),
  lastSaveAt: overMemberTracks(sql`max(${trackLastSaveAt})`),
  lastActivityAt: collectionLastActivityAt,
  createdAt: collections.createdAt,
  updatedAt: collections.updatedAt,
} as const;

const statusJoin: TableJoin = {
  table: statuses,
  on: eq(collections.statusId, statuses.id),
};

const priorityJoin: TableJoin = {
  table: priorityLevels,
  on: eq(collections.priorityId, priorityLevels.id),
};

/**
 * The joins a collection sort key reads beyond `collections`, applied by the
 * plain and the grouped page alike. A key absent here needs none.
 */
const collectionSortJoins: Partial<
  Record<keyof typeof collectionSortColumns, readonly TableJoin[]>
> = {
  status: [statusJoin],
  priority: [priorityJoin],
};

const collectionGroupKeys: Record<string, GroupKey> = {
  status: {
    keyColumn: collections.statusId,
    orderColumn: statuses.rank,
    labelColumn: statuses.name,
    joins: [statusJoin],
    noneLabel: "No status",
  },
  priority: {
    keyColumn: collections.priorityId,
    orderColumn: priorityLevels.rank,
    labelColumn: priorityLevels.name,
    joins: [priorityJoin],
    noneLabel: "No priority",
  },
};

/** Every key a collection listing groups by. */
export const collectionGroupColumns: readonly string[] =
  Object.keys(collectionGroupKeys);

type CollectionFilters = {
  archived?: ArchivedScope;
  q?: string;
  status?: number[];
  priority?: number[];
};

/**
 * Query parameters `GET /projects/:id/collections/paginated` takes. Loose, so
 * the `cf_<id>` filters a project's own fields add reach the page.
 */
export const collectionQuerySchema = paginationQuerySchema
  .extend({
    ...collectionFilterSchema.shape,
    archived: archivedScopeSchema.optional(),
  })
  .loose();

export type CollectionQuery = z.infer<typeof collectionQuerySchema>;

/**
 * The archived scope of a collection listing: live collections unless `only`
 * asks for the archived ones or `include` for both.
 */
export function collectionArchivedScope(
  scope: ArchivedScope | undefined
): SQL | undefined {
  if (scope === "include") return undefined;
  return scope === "only"
    ? isNotNull(collections.archivedAt)
    : isNull(collections.archivedAt);
}

function collectionQueryFilterSql(q: string | undefined): SQL | undefined {
  return columnsFilterQuery(
    [collections.title, collections.upc, collections.notesText],
    q
  );
}

function collectionsWhere(
  projectId: number,
  f: CollectionFilters
): SQL | undefined {
  return and(
    eq(collections.projectId, projectId),
    collectionArchivedScope(f.archived),
    collectionQueryFilterSql(f.q),
    statusFilterSql(collections.statusId, f.status),
    membershipFilterSql(collections.priorityId, f.priority)
  );
}

export async function getCollectionsPage(
  projectId: number,
  query: CollectionQuery
): Promise<Paginated<ListCollection>> {
  const { page, pageSize } = query;
  const fields = await fieldListing("collection", projectId, query);
  const sort = parseSort(query.sort, [
    ...Object.keys(collectionSortColumns),
    ...fields.sortKeys,
  ]);

  const base = and(
    eq(collections.projectId, projectId),
    collectionArchivedScope(query.archived)
  );
  const qFilter = collectionQueryFilterSql(query.q);
  const statusFilter = statusFilterSql(collections.statusId, query.status);
  const priorityFilter = membershipFilterSql(
    collections.priorityId,
    query.priority
  );
  const fieldFilter = fields.where();
  const where = and(base, qFilter, statusFilter, priorityFilter, fieldFilter);

  const fieldSort = sort ? fields.sort(sort.key) : undefined;
  const orderKey = sort
    ? (fieldSort?.order ??
      collectionSortColumns[sort.key as keyof typeof collectionSortColumns])
    : collectionLastActivityAt;
  const group = query.groupBy
    ? (ownGroupKey(collectionGroupKeys, query.groupBy) ??
      fields.group(query.groupBy) ??
      null)
    : null;
  const sortJoins = sort
    ? (fieldSort?.joins ??
      collectionSortJoins[sort.key as keyof typeof collectionSortColumns] ??
      [])
    : [];
  const sortSql = [
    // With no sort asked for, the most recently worked on lead.
    sortTerm(orderKey, sort?.desc ?? true),
    sort ? asc(collections.id) : desc(collections.id),
  ];

  const pageIds = async (): Promise<number[]> => {
    if (group) {
      return groupedIdRows(
        collections,
        collections.id,
        group,
        where,
        sortSql,
        sortJoins
      );
    }
    const idRows = await withJoins(
      db.select({ id: collections.id }).from(collections).$dynamic(),
      sortJoins
    )
      .where(where)
      .orderBy(...sortSql)
      .limit(pageSize)
      .offset(offsetOf(page, pageSize));
    return idRows.map((r) => r.id);
  };

  // Facet counts and group summaries depend only on the filter predicates and
  // group spec, so start them alongside page selection under a bounded
  // concurrency cap while the row pipeline runs in parallel.
  const limit = createConcurrencyLimiter();
  const sideQueries = settleAll([
    limit(() =>
      facetCounts(
        collections.statusId,
        collections,
        and(base, qFilter, priorityFilter, fieldFilter)
      )
    ),
    limit(() =>
      facetCounts(
        collections.priorityId,
        collections,
        and(base, qFilter, statusFilter, fieldFilter)
      )
    ),
    fields.facets(and(base, qFilter, statusFilter, priorityFilter), limit),
    group
      ? limit(() => groupSummaries(collections, group, where))
      : Promise.resolve([]),
  ]);

  const rowPipeline = (async () => {
    // The total and the id page read the same `where` but neither needs the
    // other's result, so they go out together.
    const [ids, countRows] = await settleAll([
      pageIds(),
      db.select({ value: count() }).from(collections).where(where),
    ]);
    const rowCount = countRows[0]?.value ?? 0;
    // See `listCollectionSchema`: the sub-rows draw a link, a cover, a status
    // and a priority badge per track, and nothing on the collection page's own
    // tabs.
    const hydrated = await hydratePage(ids, (ids) =>
      db.query.collections.findMany({
        where: { id: { in: ids } },
        columns: { notes: false, notesText: false },
        extras: { hasPlayableAudio: (c) => collectionHasPlayableAudio(c.id) },
        with: {
          status: true,
          priority: { columns: priorityLevelColumns },
          tracks: {
            columns: { id: true, title: true, image: true },
            extras: { hasPlayableAudio: (t) => trackHasPlayableAudio(t.id) },
            with: {
              status: true,
              priority: { columns: priorityLevelColumns },
            },
          },
        },
      })
    );
    const hydratedIds = hydrated.map((r) => r.id);
    const workRowsQuery =
      hydratedIds.length > 0
        ? db
            .select({
              id: collectionTracks.collectionId,
              finishedTrackCount: finishedTracks.mapWith(Number),
              lastSaveAt: sql<Date | null>`max(${trackLastSaveAt})`.mapWith(
                tracks.updatedAt
              ),
              lastActivityAt: sql<Date>`max(${trackLastActivityAt})`.mapWith(
                tracks.updatedAt
              ),
            })
            .from(collectionTracks)
            .innerJoin(tracks, eq(tracks.id, collectionTracks.trackId))
            .leftJoin(memberStatus, eq(memberStatus.id, tracks.statusId))
            .where(inArray(collectionTracks.collectionId, hydratedIds))
            .groupBy(collectionTracks.collectionId)
        : Promise.resolve([]);
    const [labelsByCollection, fieldValues, workRows] = await settleAll([
      getEntityLabelsBatch("collection", hydratedIds),
      valuesFor("collection", hydratedIds),
      workRowsQuery,
    ]);
    const work = new Map(workRows.map((r) => [r.id, r]));
    const rows = hydrated.map((row) => ({
      ...row,
      finishedTrackCount: work.get(row.id)?.finishedTrackCount ?? 0,
      lastSaveAt: work.get(row.id)?.lastSaveAt ?? null,
      lastActivityAt: latestDate(
        row.updatedAt,
        work.get(row.id)?.lastActivityAt
      ),
      labels: labelsByCollection.get(row.id) ?? [],
      fields: fieldValues.get(row.id) ?? {},
    }));
    return { rows, rowCount };
  })();

  const [{ rows, rowCount }, [status, priority, fieldFacets, groups]] =
    await settleAll([rowPipeline, sideQueries]);

  const facets: Facets = { status, priority, ...fieldFacets };

  return { rows, rowCount, page, pageSize, facets, groups };
}

/**
 * An `all: true` selection carries the page's archived scope among its
 * filters; an id list reaches its rows whether they are archived or not.
 */
function collectionSelectionFilters(
  selection: BulkSelection
): CollectionFilters {
  if (!("all" in selection)) return { archived: "include" };
  const f = selectionFilters(selection);
  return {
    archived: archivedScopeSchema.safeParse(f.archived).data,
    q: selectionString(f.q),
    status: selectionStatuses(f.status),
    priority: selectionIds(f.priority),
  };
}

/** The rows a selection names: its built-in filters and its `cf_<id>` ones. */
async function collectionSelectionWhere(
  projectId: number,
  selection: BulkSelection,
  executor: typeof db | Tx = db
): Promise<SQL | undefined> {
  return selectionScope(
    collections.id,
    selection,
    and(
      collectionsWhere(projectId, collectionSelectionFilters(selection)),
      await fieldFilterWhere(
        "collection",
        projectId,
        selectionFilters(selection),
        executor
      )
    )
  );
}

export async function bulkUpdateCollections(
  projectId: number,
  selection: BulkSelection,
  patch: Partial<NewCollection>,
  actorId: string,
  held?: HeldValues
): Promise<{ updated: number }> {
  const where = and(
    await collectionSelectionWhere(projectId, selection),
    held?.where
  );
  const before = await db.select().from(collections).where(where);
  const beforeById = new Map(before.map((row) => [row.id, row]));

  const updated = await db
    .update(collections)
    .set(patch)
    .where(where)
    .returning();

  await recordActivityDiffs(
    updated.map((after) => ({
      projectId,
      entityType: "collection" as const,
      entityId: after.id,
      userId: actorId,
      before: beforeById.get(after.id) ?? after,
      after,
    }))
  );

  return { updated: updated.length };
}

export async function selectCollectionIds(
  projectId: number,
  selection: BulkSelection,
  executor: typeof db | Tx = db
): Promise<number[]> {
  const where = await collectionSelectionWhere(projectId, selection, executor);
  const rows = await executor
    .select({ id: collections.id })
    .from(collections)
    .where(where)
    .orderBy(asc(collections.id));
  return rows.map((row) => row.id);
}

/**
 * Archive (or unarchive) the given collections, answering only those that
 * changed. Their tracks are left as they are, and so no session follows.
 */
export async function setCollectionsArchived(
  ids: number[],
  archived: boolean
): Promise<{ ids: number[]; sessionCount: number }> {
  if (ids.length === 0) return { ids: [], sessionCount: 0 };

  const changed = await db
    .update(collections)
    .set({ archivedAt: archived ? new Date() : null })
    .where(
      and(
        inArray(collections.id, ids),
        archived
          ? isNull(collections.archivedAt)
          : isNotNull(collections.archivedAt)
      )
    )
    .returning({ id: collections.id });
  return {
    ids: changed.map((row) => row.id).sort((a, b) => a - b),
    sessionCount: 0,
  };
}

export const collectionSummarySchema = collectionSchema
  .pick({
    id: true,
    title: true,
    image: true,
    projectId: true,
    statusId: true,
    releaseDate: true,
    updatedAt: true,
    archivedAt: true,
  })
  .extend({
    trackCount: z.number(),
    artwork: artworkSchema.nullable(),
    /** Whether any track in the collection has a version to play. */
    hasPlayableAudio: z.boolean(),
  });

export type CollectionSummary = z.infer<typeof collectionSummarySchema>;

/**
 * Every collection in a project as the sidebar and pickers read it, archived
 * ones included: `archivedAt` is theirs to leave out or flag.
 */
export async function getCollectionSummaries(
  projectId: number
): Promise<CollectionSummary[]> {
  const columns = {
    id: collections.id,
    title: collections.title,
    image: collections.image,
    projectId: collections.projectId,
    statusId: collections.statusId,
    releaseDate: collections.releaseDate,
    updatedAt: collections.updatedAt,
    archivedAt: collections.archivedAt,
  };
  const rows = await db
    .select({
      ...columns,
      trackCount: sql<number>`count(${collectionTracks.trackId})::int`,
      hasPlayableAudio: collectionHasPlayableAudio(collections.id),
    })
    .from(collections)
    .leftJoin(
      collectionTracks,
      eq(collectionTracks.collectionId, collections.id)
    )
    .where(eq(collections.projectId, projectId))
    // Every column by name: a view has no primary key to stand for the rest.
    .groupBy(...Object.values(columns))
    .orderBy(collections.title);

  const artwork = await artworkForProjectRows(projectId, rows);
  return rows.map((row, i) => ({ ...row, artwork: artwork[i] ?? null }));
}
