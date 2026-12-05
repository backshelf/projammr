import { and, eq, ne, notInArray, or, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { db, type Tx } from "../../db/index.js";
import {
  assertStatusUsable,
  isStatusUsable,
  notInProject,
} from "../../db/queries/authorization.js";
import { linkLabelsInProject } from "../../db/queries/labels.js";
import { cleanupDeletedEntities } from "../../db/queries/polymorphic-cleanup.js";
import {
  assertLevelsInProject,
  withDefaultLevel,
} from "../../db/queries/priority-levels.js";
import { projectPolicy } from "../../db/queries/project-policy.js";
import { lockTrackVersions } from "../../db/queries/track-audios.js";
import { activity } from "../../db/schema/activity.js";
import { trackAttachments } from "../../db/schema/attachments.js";
import { collectionTracks } from "../../db/schema/collections.js";
import { comments } from "../../db/schema/comments.js";
import { customFieldValues } from "../../db/schema/custom-fields.js";
import { entityLabels } from "../../db/schema/labels.js";
import { notes } from "../../db/schema/notes.js";
import {
  type Session,
  sessions,
  sessionSchema,
} from "../../db/schema/sessions.js";
import { sharelinks } from "../../db/schema/sharelinks.js";
import {
  type Track,
  trackAudios,
  trackRelations,
  tracks,
  trackSchema,
} from "../../db/schema/tracks.js";

const createTrackForSessionSchema = z.strictObject({
  title: z.string().trim().min(1),
  artists: z.array(z.string()).optional(),
  statusId: z.number().int().positive().optional(),
  priorityId: z.number().int().positive().optional(),
  explicit: z.boolean().optional(),
});

/**
 * Body of `POST /sessions/:id/assign`: either link the session to an existing
 * track in the same project, or create a new track and link the session as its
 * main set atomically.
 */
export const assignSessionSchema = z.union([
  z.strictObject({
    trackId: z.number().int().positive(),
  }),
  z.strictObject({
    createTrack: createTrackForSessionSchema,
  }),
]);

type AssignSessionInput = z.infer<typeof assignSessionSchema>;

export const assignSessionResultSchema = z.object({
  session: sessionSchema,
  track: trackSchema,
  createdTrack: z.boolean(),
});

/**
 * Body of `POST /sessions/:id/unassign`. When `revertCreatedTrackId` is
 * supplied (undoing a create-and-assign), the server removes that track only
 * if this session was linked to it and the track is still completely pristine.
 */
export const unassignSessionSchema = z.strictObject({
  revertCreatedTrackId: z.number().int().positive().optional(),
});

type UnassignSessionInput = z.infer<typeof unassignSessionSchema>;

export const unassignSessionResultSchema = z.object({
  session: sessionSchema,
  trackRemoved: z.boolean(),
});

type AssignSessionOutcome = {
  before: Session;
  session: Session;
  track: Track;
  createdTrack: boolean;
};

type UnassignSessionOutcome = {
  before: Session;
  session: Session;
  trackRemoved: boolean;
  removedTrackId: number | null;
};

/**
 * Atomically assigns a session to an existing track or to a newly created
 * track in the same project.
 *
 * - Existing track (`trackId`): locks the target track `FOR NO KEY UPDATE`
 *   before locking the session `FOR UPDATE` (matching `tracks -> sessions`
 *   lock order), checks project ownership, and decides `main` atomically under
 *   that lock — the first session on a track becomes main (`otherCount === 0`)
 *   and later links stay non-main without ever clobbering an existing main.
 * - New track (`createTrack`): creates the track with the project's policy
 *   defaults (artists, status, priority, default labels) and links the session
 *   as `main: true` in one transaction.
 */
export async function assignSession(
  sessionId: number,
  projectId: number,
  input: AssignSessionInput
): Promise<AssignSessionOutcome> {
  if ("trackId" in input) {
    const { trackId } = input;
    return db.transaction(async (tx) => {
      const [track] = await tx
        .select()
        .from(tracks)
        .where(eq(tracks.id, trackId))
        .for("no key update");

      if (!track || track.projectId !== projectId) {
        throw notInProject("Track");
      }

      const [before] = await tx
        .select()
        .from(sessions)
        .where(eq(sessions.id, sessionId))
        .for("update");

      if (!before) throw new HTTPException(404);
      if (before.projectId !== track.projectId) {
        throw notInProject("Track");
      }

      const existingOther = await tx
        .select({ id: sessions.id })
        .from(sessions)
        .where(and(eq(sessions.trackId, trackId), ne(sessions.id, sessionId)))
        .limit(1);

      const main =
        before.trackId === trackId
          ? before.main || existingOther.length === 0
          : existingOther.length === 0;

      const [updated] = await tx
        .update(sessions)
        .set({ trackId, main, updatedAt: new Date() })
        .where(eq(sessions.id, sessionId))
        .returning();

      if (!updated) throw new HTTPException(404);

      return {
        before,
        session: updated,
        track,
        createdTrack: false,
      };
    });
  }

  const { createTrack: trackInput } = input;
  await assertStatusUsable(trackInput.statusId, projectId);
  await assertLevelsInProject([trackInput.priorityId], projectId);

  const { defaults } = await projectPolicy(projectId);
  const defaultStatus =
    trackInput.statusId === undefined &&
    (await isStatusUsable(defaults.trackStatusId, projectId))
      ? { statusId: defaults.trackStatusId }
      : {};

  return db.transaction(async (tx) => {
    const [before] = await tx
      .select()
      .from(sessions)
      .where(eq(sessions.id, sessionId))
      .for("update");

    if (!before) throw new HTTPException(404);
    if (before.projectId !== projectId) throw notInProject("Session");

    // Pin createdAt and updatedAt to the same instant so a pristine check can
    // tell a freshly created track apart from one that was later edited.
    const now = new Date();
    const [createdTrack] = await tx
      .insert(tracks)
      .values(
        await withDefaultLevel(
          {
            projectId: before.projectId,
            title: trackInput.title,
            artists: trackInput.artists ?? defaults.artists,
            explicit: trackInput.explicit ?? defaults.explicit,
            ...(trackInput.statusId !== undefined
              ? { statusId: trackInput.statusId }
              : defaultStatus),
            ...(trackInput.priorityId !== undefined
              ? { priorityId: trackInput.priorityId }
              : {}),
            createdAt: now,
            updatedAt: now,
          },
          tx
        )
      )
      .returning();

    if (!createdTrack) throw new Error("Failed to create track");

    await linkLabelsInProject(
      tx,
      createdTrack.projectId,
      "track",
      createdTrack.id,
      defaults.labelIds
    );

    const [updated] = await tx
      .update(sessions)
      .set({ trackId: createdTrack.id, main: true, updatedAt: now })
      .where(eq(sessions.id, sessionId))
      .returning();

    if (!updated) throw new HTTPException(404);

    return {
      before,
      session: updated,
      track: createdTrack,
      createdTrack: true,
    };
  });
}

/**
 * Whether `track` is still completely untouched after creation (with the
 * originating session already unlinked). Any column edit, child relation,
 * extra label beyond the project's defaults, or post-create activity marks it
 * used so undo never destroys user work.
 */
async function isTrackPristine(
  tx: Tx,
  track: Track,
  defaultLabelIds: readonly number[]
): Promise<boolean> {
  if (
    track.notes != null ||
    track.image != null ||
    track.isrc != null ||
    track.iswc != null ||
    track.releaseDate != null ||
    track.archivedAt != null ||
    track.updatedAt.getTime() !== track.createdAt.getTime()
  ) {
    return false;
  }

  const labelPredicate =
    defaultLabelIds.length > 0
      ? and(
          eq(entityLabels.entityType, "track"),
          eq(entityLabels.entityId, track.id),
          notInArray(entityLabels.labelId, [...defaultLabelIds])
        )
      : and(
          eq(entityLabels.entityType, "track"),
          eq(entityLabels.entityId, track.id)
        );

  const [usage] = await tx
    .select({
      used: sql<boolean>`(
        exists (select 1 from ${sessions} where ${eq(sessions.trackId, track.id)})
        or exists (select 1 from ${trackAudios} where ${eq(trackAudios.trackId, track.id)})
        or exists (select 1 from ${notes} where ${eq(notes.trackId, track.id)})
        or exists (select 1 from ${comments} where ${and(eq(comments.targetType, "track"), eq(comments.targetId, track.id))})
        or exists (select 1 from ${trackAttachments} where ${eq(trackAttachments.trackId, track.id)})
        or exists (select 1 from ${collectionTracks} where ${eq(collectionTracks.trackId, track.id)})
        or exists (select 1 from ${trackRelations} where ${or(eq(trackRelations.fromTrackId, track.id), eq(trackRelations.toTrackId, track.id))})
        or exists (select 1 from ${customFieldValues} where ${eq(customFieldValues.trackId, track.id)})
        or exists (select 1 from ${sharelinks} where ${and(eq(sharelinks.entityType, "track"), eq(sharelinks.entityId, track.id))})
        or exists (select 1 from ${entityLabels} where ${labelPredicate})
        or exists (select 1 from ${activity} where ${and(eq(activity.entityType, "track"), eq(activity.entityId, track.id), ne(activity.action, "created"))})
      )`,
    })
    .from(tracks)
    .where(eq(tracks.id, track.id));

  return !(usage?.used ?? true);
}

/**
 * Unlinks a session from its track (`trackId: null, main: false`). When
 * `revertCreatedTrackId` names the track the session was linked to, removes
 * that track inside the same transaction only if it belongs to the same
 * project and has not been modified or added to since creation.
 */
export async function unassignSession(
  sessionId: number,
  projectId: number,
  input: UnassignSessionInput
): Promise<UnassignSessionOutcome> {
  const { revertCreatedTrackId } = input;
  const defaultLabelIds =
    revertCreatedTrackId != null
      ? (await projectPolicy(projectId)).defaults.labelIds
      : [];

  return db.transaction(async (tx) => {
    let candidateTrack: Track | undefined;
    if (revertCreatedTrackId != null) {
      // Follow lock order: track analysis/versions lock, then tracks row, then
      // sessions row (`tracks -> sessions`), matching `deleteTrack` and
      // `patchSession`.
      const [candidateCheck] = await tx
        .select({ id: tracks.id })
        .from(tracks)
        .where(
          and(
            eq(tracks.id, revertCreatedTrackId),
            eq(tracks.projectId, projectId)
          )
        );

      if (candidateCheck) {
        await lockTrackVersions(tx, [revertCreatedTrackId]);
        [candidateTrack] = await tx
          .select()
          .from(tracks)
          .where(
            and(
              eq(tracks.id, revertCreatedTrackId),
              eq(tracks.projectId, projectId)
            )
          )
          .for("update");
      }
    }

    const [before] = await tx
      .select()
      .from(sessions)
      .where(eq(sessions.id, sessionId))
      .for("update");

    if (!before) throw new HTTPException(404);
    if (before.projectId !== projectId) throw notInProject("Session");

    const [updated] = await tx
      .update(sessions)
      .set({ trackId: null, main: false, updatedAt: new Date() })
      .where(eq(sessions.id, sessionId))
      .returning();

    if (!updated) throw new HTTPException(404);

    let trackRemoved = false;
    let removedTrackId: number | null = null;

    if (
      candidateTrack &&
      candidateTrack.projectId === before.projectId &&
      before.trackId === candidateTrack.id &&
      (await isTrackPristine(tx, candidateTrack, defaultLabelIds))
    ) {
      await cleanupDeletedEntities(tx, "track", candidateTrack.id);
      await tx.delete(tracks).where(eq(tracks.id, candidateTrack.id));
      trackRemoved = true;
      removedTrackId = candidateTrack.id;
    }

    return {
      before,
      session: updated,
      trackRemoved,
      removedTrackId,
    };
  });
}
