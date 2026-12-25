"use client";

import { usePlayerActions } from "@/components/music-player/player-hooks";
import type { MusicPlayerTrack } from "@/components/music-player/types";
import { useLatestRef } from "@workspace/ui/hooks/use-latest-ref";
import { useSearchParams } from "next/navigation";
import { useEffect } from "react";

/**
 * Puts the player at the moment the address names (`?t=`, in seconds), without
 * playing. Once per address: what the listener does after that stands.
 */
export function useLinkedMoment(
  playable: MusicPlayerTrack | null,
  version: number | undefined
) {
  const searchParams = useSearchParams();
  const { cue } = usePlayerActions();
  const t = searchParams?.get("t") ?? null;
  const linkedVersion = searchParams?.get("version") ?? null;
  const comment = searchParams?.get("comment") ?? null;
  const playableRef = useLatestRef(playable);
  // Which version is shown is the listener's from here on, so it is read as
  // the address arrives and does not cue again when it changes.
  const versionRef = useLatestRef(version);

  useEffect(() => {
    const seconds = Number(t);
    if (t === null || t === "" || !Number.isFinite(seconds) || seconds < 0)
      return;
    if (!playableRef.current) return;
    if (linkedVersion !== null && Number(linkedVersion) !== versionRef.current)
      return;
    cue(playableRef.current, seconds);
  }, [t, linkedVersion, comment, cue, playableRef, versionRef]);
}
