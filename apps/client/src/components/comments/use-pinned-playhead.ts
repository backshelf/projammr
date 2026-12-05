"use client";

import { useMusicPlayerStore } from "@/components/music-player/player-hooks";
import { useShellPolicy } from "@/lib/policies/provider";
import { useCallback, useState } from "react";

/**
 * Shared playhead-pinning state for timecoded audio comment composers:
 * defaults to the viewer's `audioCommentPinned` policy while the target audio
 * is loaded, resets whenever the target audio or loaded state changes, and
 * freezes the captured position when composing starts so the chip stays still
 * while typing.
 */
export function usePinnedPlayhead(key: number, isLoaded: boolean) {
  const store = useMusicPlayerStore();
  const { audioCommentPinned } = useShellPolicy();

  const pinnedByDefault = audioCommentPinned && isLoaded;
  const [pinned, setPinned] = useState(pinnedByDefault);
  const [composePosition, setComposePosition] = useState(() =>
    isLoaded ? Math.round(store.getProgress() * 1000) : 0
  );
  const [pinnedFor, setPinnedFor] = useState({ key, isLoaded });

  if (pinnedFor.key !== key || pinnedFor.isLoaded !== isLoaded) {
    setPinnedFor({ key, isLoaded });
    setPinned(pinnedByDefault);
    if (isLoaded) setComposePosition(Math.round(store.getProgress() * 1000));
  }

  const capturePosition = useCallback(() => {
    setComposePosition(Math.round(store.getProgress() * 1000));
  }, [store]);

  const togglePinned = useCallback(() => {
    if (!pinned) capturePosition();
    setPinned((value) => !value);
  }, [pinned, capturePosition]);

  const pinNow = useCallback(() => {
    capturePosition();
    setPinned(true);
  }, [capturePosition]);

  return {
    pinned,
    composePosition,
    capturePosition,
    togglePinned,
    pinNow,
  };
}
