import { and, eq, inArray, or } from "drizzle-orm";
import type { Tx } from "../index.js";
import { collections } from "../schema/collections.js";
import { comments } from "../schema/comments.js";
import type { rawCommentTargetEnum } from "../schema/enums.js";
import { type Sharelink, sharelinks } from "../schema/sharelinks.js";
import { trackAudios, tracks } from "../schema/tracks.js";
import { clearEntityLabels, type LabelTarget } from "./labels.js";

type CommentTarget = (typeof rawCommentTargetEnum)[number];
type SharelinkEntity = Sharelink["entityType"];

function toIds(ids: number | readonly number[]): number[] {
  return typeof ids === "number" ? [ids] : [...ids];
}

/**
 * Deletes every polymorphic comment targeting `targetType` rows in `targetIds`.
 * `comments` has no foreign key to individual entities or `track_audios`, so
 * entity deletes and track-audio removals call this inside their transaction.
 */
export async function deleteCommentsForTargets(
  tx: Tx,
  targetType: CommentTarget,
  targetIds: number | readonly number[]
): Promise<void> {
  const ids = toIds(targetIds);
  if (ids.length === 0) return;
  await tx
    .delete(comments)
    .where(
      and(eq(comments.targetType, targetType), inArray(comments.targetId, ids))
    );
}

/**
 * Deletes every polymorphic `track_audio` comment belonging to `trackIds`.
 * Must run before the `tracks` rows are deleted so `track_audios` still exist.
 */
export async function deleteTrackAudioCommentsForTracks(
  tx: Tx,
  trackIds: number | readonly number[]
): Promise<void> {
  const ids = toIds(trackIds);
  if (ids.length === 0) return;
  await tx
    .delete(comments)
    .where(
      and(
        eq(comments.targetType, "track_audio"),
        inArray(
          comments.targetId,
          tx
            .select({ id: trackAudios.id })
            .from(trackAudios)
            .where(inArray(trackAudios.trackId, ids))
        )
      )
    );
}

/**
 * Deletes every polymorphic share link targeting `entityType` rows in
 * `entityIds` (cascading `sharelink_snapshot_track_audios`).
 */
async function deleteSharelinksForEntities(
  tx: Tx,
  entityType: SharelinkEntity,
  entityIds: number | readonly number[]
): Promise<void> {
  const ids = toIds(entityIds);
  if (ids.length === 0) return;
  await tx
    .delete(sharelinks)
    .where(
      and(
        eq(sharelinks.entityType, entityType),
        inArray(sharelinks.entityId, ids)
      )
    );
}

/**
 * Deletes every polymorphic share link owned by any collection or track in
 * `projectId`. Must run before `tracks` and `collections` are deleted.
 */
export async function deleteSharelinksForProject(
  tx: Tx,
  projectId: number
): Promise<void> {
  await tx
    .delete(sharelinks)
    .where(
      or(
        and(
          eq(sharelinks.entityType, "collection"),
          inArray(
            sharelinks.entityId,
            tx
              .select({ id: collections.id })
              .from(collections)
              .where(eq(collections.projectId, projectId))
          )
        ),
        and(
          eq(sharelinks.entityType, "track"),
          inArray(
            sharelinks.entityId,
            tx
              .select({ id: tracks.id })
              .from(tracks)
              .where(eq(tracks.projectId, projectId))
          )
        )
      )
    );
}

/**
 * Removes all polymorphic rows (`entity_labels`, `comments`, and `sharelinks`)
 * referencing `entityType` rows in `entityIds`. When called before deleting
 * `tracks`, also deletes `track_audio` comments for those tracks' versions.
 */
export async function cleanupDeletedEntities(
  tx: Tx,
  entityType: LabelTarget,
  entityIds: number | readonly number[]
): Promise<void> {
  const ids = toIds(entityIds);
  if (ids.length === 0) return;
  await clearEntityLabels(tx, entityType, ids);
  await deleteCommentsForTargets(tx, entityType, ids);
  if (entityType === "track") {
    await deleteTrackAudioCommentsForTracks(tx, ids);
    await deleteSharelinksForEntities(tx, "track", ids);
  } else if (entityType === "collection") {
    await deleteSharelinksForEntities(tx, "collection", ids);
  }
}
