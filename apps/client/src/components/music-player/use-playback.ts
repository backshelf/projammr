"use client";

import {
  type ListQueue,
  usePlayList,
} from "@/components/music-player/PlayList";
import {
  collectionToPlayable,
  trackToPlayable,
} from "@/components/music-player/play-track";
import {
  useIsCurrent,
  useIsPlaying,
  usePlayerActions,
} from "@/components/music-player/player-hooks";
import {
  collectionOrigin,
  type MusicPlayerTrack,
  type QueueOrigin,
} from "@/components/music-player/types";
import { usePlaybackPolicy } from "@/lib/policies/provider";
import { useCallback, useState } from "react";

export type PlaybackSubject = {
  kind: "track" | "collection";
  id: number;
  title?: string;
  /** The collection a track is being played from, for "play from here". */
  collectionId?: number;
  /** An already-resolved version of the track, when the caller holds one. */
  playable?: MusicPlayerTrack;
  /** Set when there is nothing in it to play, so no surface offers to. */
  noAudio?: boolean;
};

/**
 * Playback of one entity from any surface that shows it — the desktop row's
 * play column, the phone card's artwork, the action sheet's Play row. The
 * subject is resolved to playable items on demand; a subject that is already
 * loaded toggles the transport instead of resolving again. A track listed
 * among others plays on from there: down the list it is a row of, in the order
 * on screen, else through `collectionId`'s running order.
 */
export function usePlayback({
  kind,
  id,
  title,
  collectionId,
  playable,
}: PlaybackSubject) {
  const { playNow, playNext, enqueue, togglePlay } = usePlayerActions();
  const isLoaded = useIsCurrent(kind, id, playable?.asset.id);
  const isPlaying = useIsPlaying();
  const [loading, setLoading] = useState(false);
  const { versionToPlay, noAudioFallback, rowPlayContext } =
    usePlaybackPolicy();
  const list = usePlayList();
  const playsOn =
    kind === "track" &&
    rowPlayContext === "collection" &&
    (list !== null || collectionId !== undefined);

  const showPause = isLoaded && isPlaying;

  const resolve = useCallback((): Promise<MusicPlayerTrack[] | null> => {
    if (playable) return Promise.resolve([playable]);
    return kind === "track"
      ? trackToPlayable(id, { versionToPlay, noAudioFallback }, title)
      : collectionToPlayable(id, versionToPlay);
  }, [kind, id, title, playable, versionToPlay, noAudioFallback]);

  const run = useCallback(
    async (apply: (items: MusicPlayerTrack[]) => void) => {
      setLoading(true);
      try {
        const items = await resolve();
        if (items && items.length > 0) apply(items);
      } finally {
        setLoading(false);
      }
    },
    [resolve]
  );

  const playInContext = useCallback(async () => {
    if (!playsOn) {
      return run((items) =>
        playNow(
          items,
          0,
          kind === "collection" ? collectionOrigin(id, items, title) : null
        )
      );
    }
    setLoading(true);
    try {
      let queue: ListQueue | null = null;
      let origin: QueueOrigin | null = null;
      if (list) {
        queue = await list.queueFrom(id);
        if (queue) origin = list.origin(queue.items);
      } else if (collectionId !== undefined) {
        const items = await collectionToPlayable(collectionId, versionToPlay);
        if (items) {
          const start = items.findIndex((item) => item.ownerId === id);
          queue = { items, start };
          origin = collectionOrigin(collectionId, items);
        }
      }
      if (!queue) return;
      const { items, start } = queue;
      const listed = items[start]?.ownerId === id;
      if (listed && !playable) return playNow(items, start, origin);

      // Not a version the list plays: the one the caller holds, or a file
      // standing in for a track with none. It plays in the row's place.
      const own = (await resolve())?.[0];
      if (!own) return;
      if (listed) return playNow(items.with(start, own), start, origin);
      if (start < 0 || own.trackAudio) return playNow([own]);
      playNow(items.toSpliced(start, 0, own), start, origin);
    } finally {
      setLoading(false);
    }
  }, [
    kind,
    collectionId,
    list,
    playsOn,
    id,
    title,
    playable,
    versionToPlay,
    resolve,
    run,
    playNow,
  ]);

  const toggle = useCallback(
    () => (isLoaded ? togglePlay() : playInContext()),
    [isLoaded, togglePlay, playInContext]
  );

  const queueNext = useCallback(() => run(playNext), [run, playNext]);
  const queueLast = useCallback(() => run(enqueue), [run, enqueue]);

  return {
    isLoaded,
    showPause,
    loading,
    /** Whether playing carries on past this subject, through what it is in. */
    playsOn,
    toggle,
    playInContext,
    queueNext,
    queueLast,
  };
}
