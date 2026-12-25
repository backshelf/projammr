"use client";

import type { TableActionResult } from "@/components/tables/generic-table-types";
import { setTrackOrder, unlinkTracks } from "@/entities/collection/api";
import { browserApi } from "@/lib/browser-api";
import { clientGetCollectionTrackSummaries } from "@/lib/client-api";
import {
  applyMutation,
  defineMutation,
  type MutationRouter,
} from "@/lib/mutation";
import type { ActionError } from "@workspace/api/api";
import { isActionError } from "@workspace/api/lib/action-result";
import { pluralizeCount } from "@workspace/session-diff/format";

/** Writes a collection's whole running order, adding any track not in it. */
const setCollectionOrder = (collectionId: number, trackIds: number[]) =>
  defineMutation(
    () => setTrackOrder(browserApi, collectionId, trackIds),
    ["route", "collection-tracks"]
  );

/** `ids` with `id` moved to where `overId` stands; null when either is missing. */
export function movedTo(
  ids: number[],
  id: number,
  overId: number
): number[] | null {
  const from = ids.indexOf(id);
  const to = ids.indexOf(overId);
  if (from < 0 || to < 0) return null;
  const order = ids.toSpliced(from, 1);
  order.splice(to, 0, id);
  return order;
}

/**
 * Moves a track to where another stands in its collection. The order sent is
 * the collection's whole one, read first, because a table may have only some
 * of the tracks loaded and one left out would lose its number.
 */
export const moveTrackInCollection = (
  collectionId: number,
  trackId: number,
  overTrackId: number
) =>
  defineMutation(async (): Promise<{ ok: true } | ActionError> => {
    const tracks = await clientGetCollectionTrackSummaries(collectionId);
    if (isActionError(tracks)) return tracks;
    const order = movedTo(
      tracks.map((track) => track.id),
      trackId,
      overTrackId
    );
    if (!order) return { error: "That track is no longer in the collection" };
    const result = await setTrackOrder(browserApi, collectionId, order);
    return isActionError(result) ? result : { ok: true };
  }, ["route", "collection-tracks"]);

type RemoveInput = {
  collectionId: number;
  trackIds: number[];
  /** Names the track in the message when there is just one. */
  title?: string;
  /** Refreshed once the request succeeds; the same one serves the Undo. */
  router: MutationRouter;
};

/**
 * Takes tracks out of a collection and leaves them in the project. The Undo
 * puts back exactly those that left, each where it was in the running order.
 */
export async function removeTracksFromCollection({
  collectionId,
  trackIds,
  title,
  router,
}: RemoveInput): Promise<TableActionResult> {
  const result = await applyMutation(
    defineMutation(
      () => unlinkTracks(browserApi, collectionId, trackIds),
      ["route", "collection-tracks"]
    ),
    router
  );
  if (isActionError(result)) return { ok: false, message: result.error };

  const { removed, previousOrder } = result;
  const named =
    title !== undefined && removed.length === 1
      ? title
      : pluralizeCount(removed.length, "track");
  return {
    ok: true,
    message: `Removed ${named} from the collection`,
    undo: async () => {
      const restored = await applyMutation(
        setCollectionOrder(collectionId, previousOrder),
        router
      );
      return isActionError(restored)
        ? { ok: false, message: restored.error }
        : { ok: true, message: `Put ${named} back in the collection` };
    },
  };
}
