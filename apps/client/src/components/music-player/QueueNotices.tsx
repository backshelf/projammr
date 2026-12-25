"use client";

import { useNowPlaying } from "@/components/music-player/now-playing-context";
import { useMusicPlayerStore } from "@/components/music-player/player-hooks";
import type { PlayerNotice } from "@/components/music-player/player-store";
import { toastActionResult } from "@/lib/action-toast";
import { useFeedbackPolicy } from "@/lib/policies/provider";
import { useLatestRef } from "@workspace/ui/hooks/use-latest-ref";
import { useEffect } from "react";
import { toast } from "sonner";

/** One toast for everything queued, so queueing ten tracks does not stack ten. */
const QUEUED_TOAST = "player-queued";

type QueuedNotice = Extract<PlayerNotice, { kind: "queued" }>;
type LostNotice = Exclude<PlayerNotice, QueuedNotice>;

const LOST: Record<LostNotice["kind"], string> = {
  cleared: "Queue cleared",
  replaced: "Your queue was replaced",
  closed: "Player closed",
};

/** What the toast for queueing `count` tracks says. */
export const queuedMessage = ({ count, next }: QueuedNotice) => {
  if (count === 1) return next ? "Playing next" : "Added to queue";
  return next
    ? `Playing ${count} tracks next`
    : `Added ${count} tracks to queue`;
};

/**
 * Says what the player did to the queue: what was queued, with the way to see
 * it, and anything the listener lost from it, with the way to have it back.
 */
export function QueueNotices() {
  const store = useMusicPlayerStore();
  const { undoWindowMs } = useFeedbackPolicy();
  const { open, view, setOpen, setView } = useNowPlaying();
  const showingQueue = open && view === "queue";

  const announceRef = useLatestRef((notice: PlayerNotice) => {
    if (notice.kind === "queued") {
      toast.success(queuedMessage(notice), {
        id: QUEUED_TOAST,
        action: showingQueue
          ? undefined
          : {
              label: "Up next",
              onClick: () => {
                setView("queue");
                setOpen(true);
              },
            },
      });
      return;
    }
    toastActionResult(
      {
        ok: true,
        message: LOST[notice.kind],
        undo: async () => {
          notice.undo();
          return { ok: true, message: "Queue restored" };
        },
      },
      undoWindowMs
    );
  });

  useEffect(
    () => store.subscribeNotices((notice) => announceRef.current(notice)),
    [store, announceRef]
  );

  return null;
}
