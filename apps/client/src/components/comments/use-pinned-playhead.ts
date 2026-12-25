"use client";

import {
  useHeardOffset,
  useMusicPlayerStore,
} from "@/components/music-player/player-hooks";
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
  const offset = useHeardOffset();
  const positionNow = useCallback(
    () => Math.max(0, Math.round((store.getProgress() + offset) * 1000)),
    [store, offset]
  );
  const { audioCommentPinned } = useShellPolicy();

  const pinnedByDefault = audioCommentPinned && isLoaded;
  const [pinned, setPinned] = useState(pinnedByDefault);
  const [composePosition, setComposePosition] = useState(() =>
    isLoaded ? positionNow() : 0
  );
  const [pinnedFor, setPinnedFor] = useState({ key, isLoaded });

  if (pinnedFor.key !== key || pinnedFor.isLoaded !== isLoaded) {
    setPinnedFor({ key, isLoaded });
    setPinned(pinnedByDefault);
    if (isLoaded) setComposePosition(positionNow());
  }

  const capturePosition = useCallback(() => {
    setComposePosition(positionNow());
  }, [positionNow]);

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
