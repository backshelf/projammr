"use client";

import type { ComposeTime } from "@/components/comments/CommentCompose";
import {
  useCurrentAssetId,
  useMusicPlayerStore,
} from "@/components/music-player/player-hooks";
import { useShellPolicy } from "@/lib/policies/provider";
import { useMemo } from "react";

/**
 * How a composer on one audio version reads the time: off the player while it
 * holds this version, and typed by hand otherwise. The viewer's
 * `audioCommentPinned` policy decides whether opening the composer takes the
 * time by itself.
 */
export function useComposeTime(
  assetId: number,
  durationMs?: number | null
): ComposeTime {
  const store = useMusicPlayerStore();
  const loaded = useCurrentAssetId() === assetId;
  const { audioCommentPinned } = useShellPolicy();

  return useMemo(
    () => ({
      now: () => (loaded ? Math.round(store.getProgress() * 1000) : null),
      catches: audioCommentPinned,
      durationMs,
    }),
    [store, loaded, audioCommentPinned, durationMs]
  );
}
