"use client";

import { MatchEqSyncHost } from "@/components/lab/MatchEqSyncHost";
import { NowPlayingProvider } from "@/components/music-player/now-playing-context";
import { NowPlayingHost } from "@/components/music-player/NowPlayingHost";
import { PlayerStoreContext } from "@/components/music-player/player-hooks";
import type { PlayerInitial } from "@/components/music-player/player-initial";
import { createProjectTargetResolver } from "@/components/music-player/project-target";
import {
  browserStorage,
  scopedStorage,
} from "@/components/music-player/player-storage";
import { createPlayerStore } from "@/components/music-player/player-store";
import { LabNotices } from "@/components/music-player/LabNotices";
import { QueueNotices } from "@/components/music-player/QueueNotices";
import { readEffectiveSettings } from "@/lib/settings/browser-read";
import { useLabPolicy, usePlaybackPolicy } from "@/lib/policies/provider";
import { useEffect, useMemo, useRef, useState } from "react";

/**
 * Mounts the player. `initial` is what the store starts with — read once, when
 * the store is built; after that the store's rules follow the policies
 * provider above, so a changed policy applies without a reload while the
 * listener's own live state (volume, the Lab) stays theirs.
 *
 * Each track normalises to the target of the project it belongs to, read from
 * that project's effective settings, rather than the policy's. A mount with
 * `perProjectTarget` off (the share page, whose guest cannot read project
 * settings) plays every track at the policy's.
 *
 * `listener` is who the browser keeps the queue, the place in it, the volume
 * and the Lab for: a signed-in user's id. Without one (the share page) the
 * visitor's volume and Lab are kept apart from every account's, and the queue
 * is not kept at all. It is read once, as `initial` is: signing in or out
 * loads the page anew, and a later render that could not read the session
 * must not stop the music.
 */
export function MusicPlayerProvider({
  initial,
  listener = null,
  perProjectTarget = true,
  mountNowPlaying = true,
  children,
}: {
  initial: PlayerInitial;
  listener?: string | null;
  perProjectTarget?: boolean;
  mountNowPlaying?: boolean;
  children: React.ReactNode;
}) {
  const [keptFor] = useState(listener);
  // Strict Mode calls this initializer twice and throws one store away, so
  // creating a store must stay free of side effects outside its own audio
  // element — anything document-global belongs in the effect below.
  const [store] = useState(() =>
    createPlayerStore({
      initial,
      persist: scopedStorage(browserStorage(), keptFor ?? "visitor"),
      resolveProjectTarget: perProjectTarget
        ? createProjectTargetResolver(readEffectiveSettings)
        : undefined,
    })
  );
  const userPlayback = usePlaybackPolicy();
  const playback = useMemo(
    () =>
      keptFor === null
        ? { ...userPlayback, persistQueue: false }
        : userPlayback,
    [keptFor, userPlayback]
  );
  const lab = useLabPolicy();

  const pendingDestroyRef = useRef<{ cancel: () => void } | null>(null);

  // The OS media keys are a document-global system: claim them while mounted,
  // and release them — along with playback and the store's audio/timer
  // resources — when the provider unmounts. Deferring `destroy()` by one
  // microtask lets React Strict Mode's synchronous cleanup -> remount cancel
  // teardown while still tearing down promptly on a real unmount.
  useEffect(() => {
    pendingDestroyRef.current?.cancel();
    pendingDestroyRef.current = null;

    const release = store.bindMediaSession();
    return () => {
      release();
      store.actions.pause();
      let cancelled = false;
      pendingDestroyRef.current = {
        cancel: () => {
          cancelled = true;
        },
      };
      queueMicrotask(() => {
        if (cancelled) return;
        pendingDestroyRef.current = null;
        store.destroy();
      });
    };
  }, [store]);

  useEffect(() => {
    store.setPolicy({ playback, lab });
  }, [store, playback, lab]);

  // A kept queue is fetched afresh from the network, which only a store that
  // mounted should start.
  useEffect(() => {
    store.restoreQueue();
  }, [store]);

  // A phone gives a page no warning past being hidden, so that is when the
  // place in the track is written, as well as when the page goes for good.
  useEffect(() => {
    const keep = () => store.keepNow();
    const keepIfHidden = () => {
      if (document.visibilityState === "hidden") keep();
    };
    window.addEventListener("pagehide", keep);
    document.addEventListener("visibilitychange", keepIfHidden);
    return () => {
      window.removeEventListener("pagehide", keep);
      document.removeEventListener("visibilitychange", keepIfHidden);
    };
  }, [store]);

  return (
    <PlayerStoreContext value={store}>
      <MatchEqSyncHost />
      <NowPlayingProvider>
        <QueueNotices />
        <LabNotices />
        {/* The view is a surface over whatever page is showing, so it hangs
            off the provider rather than off either of the surfaces that
            open it; shells with a CommandProvider mount NowPlayingHost inside
            it so sheet scopes and key hints read the registry. */}
        {mountNowPlaying ? <NowPlayingHost /> : null}
        {children}
      </NowPlayingProvider>
    </PlayerStoreContext>
  );
}
