"use client";

import type { ComposeTime } from "@/components/comments/CommentCompose";
import {
  useHeardOffset,
  useHeardTrack,
  useMusicPlayerStore,
} from "@/components/music-player/player-hooks";
import { useShellPolicy } from "@/lib/policies/provider";
import { useMemo } from "react";

/**
 * How a composer on one audio version reads the time: off the player while this
 * version is the one heard, and typed by hand otherwise. The viewer's
 * `audioCommentPinned` policy decides whether opening the composer takes the
 * time by itself.
 */
export function useComposeTime(
  assetId: number,
  durationMs?: number | null
): ComposeTime {
  const store = useMusicPlayerStore();
  const heard = useHeardTrack()?.asset.id === assetId;
  const offset = useHeardOffset();
  const { audioCommentPinned } = useShellPolicy();

  return useMemo(
    () => ({
      now: () =>
        heard
          ? Math.max(0, Math.round((store.getProgress() + offset) * 1000))
          : null,
      catches: audioCommentPinned,
      durationMs,
    }),
    [store, heard, offset, audioCommentPinned, durationMs]
  );
}
