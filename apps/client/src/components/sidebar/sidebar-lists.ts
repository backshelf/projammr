/**
 * What the sidebar lists, and the palette beside it: the recently edited
 * slices and the order of a project's collections, each as the shell policy
 * says.
 */

import type { CollectionOrder, ShellPolicy } from "@/lib/policies/shell";
import { collectionSorter } from "@/lib/utils";
import type { CollectionSummary, Pin, TrackSummary } from "@workspace/api/api";

type RecentsPolicy = Pick<ShellPolicy, "recentItems" | "recentsSkipArchived">;

const first = <T>(items: T[], policy: RecentsPolicy): T[] =>
  items.slice(0, Math.max(0, policy.recentItems));

/**
 * The tracks last worked on, in the server's newest-first order. While
 * the policy skips archived tracks they are left out before the count is
 * taken, so they never use up a place.
 */
export function recentTracks<T extends { archivedAt: string | null }>(
  tracks: readonly T[],
  policy: RecentsPolicy
): T[] {
  return first(
    tracks.filter(
      (track) => !policy.recentsSkipArchived || track.archivedAt === null
    ),
    policy
  );
}

/** A pin with the row it points at. */
export type PinnedItem<Track = TrackSummary, Collection = CollectionSummary> =
  { kind: "track"; row: Track } | { kind: "collection"; row: Collection };

/**
 * The pins that point at something in these lists, in the order they were
 * pinned. Callers leave archived rows out of the lists: a pin on one stays,
 * unlisted, until the row is unarchived.
 */
export function pinnedItems<
  Track extends { id: number },
  Collection extends { id: number },
>(
  pins: readonly Pin[],
  tracks: readonly Track[],
  collections: readonly Collection[]
): PinnedItem<Track, Collection>[] {
  return pins.flatMap(({ kind, id }): PinnedItem<Track, Collection>[] => {
    if (kind === "track") {
      const row = tracks.find((track) => track.id === id);
      return row ? [{ kind, row }] : [];
    }
    const row = collections.find((collection) => collection.id === id);
    return row ? [{ kind, row }] : [];
  });
}

/** The most recently edited sessions, those of archived tracks skipped as
 *  archived tracks are. */
export function recentSessions<T extends { archived: boolean }>(
  sessions: readonly T[],
  policy: RecentsPolicy
): T[] {
  return first(
    sessions.filter(
      (session) => !policy.recentsSkipArchived || !session.archived
    ),
    policy
  );
}

/**
 * The most recently edited notes. The list endpoint puts pinned notes first;
 * a recents list wants the newest whether pinned or not.
 */
export function recentNotes<T extends { updatedAt: string }>(
  notes: readonly T[],
  policy: RecentsPolicy
): T[] {
  return first(
    [...notes].sort(
      (a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)
    ),
    policy
  );
}

type OrderedCollection = {
  title: string;
  releaseDate: string | null;
  updatedAt: string;
};

const COLLECTION_ORDERS: Record<
  CollectionOrder,
  (a: OrderedCollection, b: OrderedCollection) => number
> = {
  release: collectionSorter,
  title: (a, b) => a.title.localeCompare(b.title),
  edited: (a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt),
};

/** A project's collections in the order the sidebar lists them. */
export function orderCollections<T extends OrderedCollection>(
  collections: readonly T[],
  order: CollectionOrder
): T[] {
  return [...collections].sort(COLLECTION_ORDERS[order]);
}
