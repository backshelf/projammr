"use client";

import { tracksToPlayable } from "@/components/music-player/play-track";
import { usePlayerActions } from "@/components/music-player/player-hooks";
import {
  collectionOrigin,
  type MusicPlayerTrack,
  type QueueOrigin,
} from "@/components/music-player/types";
import { usePlaybackPolicy } from "@/lib/policies/provider";
import type { TrackListQuery } from "@/lib/client-api";
import {
  createContext,
  type ReactNode,
  use,
  useLayoutEffect,
  useMemo,
  useRef,
} from "react";
import { toast } from "sonner";

/** A list's queue, and where in it to start. */
export type ListQueue = { items: MusicPlayerTrack[]; start: number };

/**
 * The list a row is shown in, as playback sees it: Play on a row carries on
 * down the list in the order on screen.
 */
export type PlayList = {
  /**
   * The queue the list makes, starting at track `from`. `start` names another
   * track when `from` has no version to play. Null, having said why, when the
   * list could not be read.
   */
  queueFrom: (from: number) => Promise<ListQueue | null>;
  /** The collection the list is of, where it is one's. */
  origin: (items: readonly MusicPlayerTrack[]) => QueueOrigin | null;
  /** Plays the whole list from the top, or only `ids`, in that order. */
  play: (ids?: readonly number[]) => Promise<void>;
  /** The same, after everything already queued. */
  enqueue: (ids?: readonly number[]) => Promise<void>;
};

const PlayListContext = createContext<PlayList | null>(null);

/** The list the caller is a row of, or null outside one. */
export const usePlayList = () => use(PlayListContext);

/**
 * Makes `children` the rows of one project's track listing. `query` is the
 * listing's own query as it stands, sort and filters included; it is read when
 * something plays, so changing it re-renders no row. A short list put together
 * from more than one listing names its tracks with `ids` instead.
 */
export function TrackPlayList({
  projectId,
  collectionId,
  query,
  ids: named,
  children,
}: {
  projectId: number;
  /** The collection the listing is the track list of. */
  collectionId?: number;
  children: ReactNode;
} & (
  | { query: () => TrackListQuery; ids?: undefined }
  | { query?: undefined; ids: readonly number[] }
)) {
  const { playNow, enqueue } = usePlayerActions();
  const { versionToPlay } = usePlaybackPolicy();
  const queryRef = useRef(query);
  const namedRef = useRef(named);
  useLayoutEffect(() => {
    queryRef.current = query;
    namedRef.current = named;
  });

  const list = useMemo((): PlayList => {
    const origin: PlayList["origin"] = (items) =>
      collectionId === undefined ? null : collectionOrigin(collectionId, items);

    const read = async (ids = namedRef.current) => {
      const queue = await tracksToPlayable(projectId, versionToPlay, {
        query: queryRef.current?.(),
        ids,
      });
      if (!queue) return null;
      if (queue.items.length > 0) return queue.items;
      toast.error("None of these tracks have audio yet");
      return null;
    };

    return {
      origin,
      queueFrom: (from) =>
        tracksToPlayable(projectId, versionToPlay, {
          query: queryRef.current?.(),
          ids: namedRef.current,
          from,
        }),
      async play(ids) {
        const items = await read(ids);
        if (items) playNow(items, 0, origin(items));
      },
      async enqueue(ids) {
        const items = await read(ids);
        if (items) enqueue(items);
      },
    };
  }, [projectId, collectionId, versionToPlay, playNow, enqueue]);

  return <PlayListContext value={list}>{children}</PlayListContext>;
}

/** Makes `children` the rows of a short list whose audio is all in hand. */
export function FixedPlayList({
  items,
  children,
}: {
  items: MusicPlayerTrack[];
  children: ReactNode;
}) {
  const { playNow, enqueue } = usePlayerActions();
  const list = useMemo((): PlayList => {
    const pick = (ids?: readonly number[]) =>
      ids ? items.filter((item) => ids.includes(item.ownerId)) : items;
    return {
      origin: () => null,
      queueFrom: async (from) => ({
        items,
        start: items.findIndex((item) => item.ownerId === from),
      }),
      play: async (ids) => playNow(pick(ids)),
      enqueue: async (ids) => enqueue(pick(ids)),
    };
  }, [items, playNow, enqueue]);

  return <PlayListContext value={list}>{children}</PlayListContext>;
}
