"use client";

import {
  useCurrentTrack,
  useIsPlaying,
  useLabAltering,
  useLabBypass,
  useLabSummary,
  useMusicPlayerStore,
  usePlayerActions,
} from "@/components/music-player/player-hooks";
import { useLatestRef } from "@workspace/ui/hooks/use-latest-ref";
import { useEffect, useRef } from "react";
import { toast } from "sonner";

const LAB_TOAST = "player-lab";

/**
 * Speaks up at the two moments a tuned Lab would otherwise surprise: the first
 * play after a reload, which leaves it off, and the first other track it
 * carries on to, which it stays on for. Each is asked once.
 */
export function LabNotices() {
  const current = useCurrentTrack();
  const isPlaying = useIsPlaying();
  const altering = useLabAltering();
  const bypassed = useLabBypass();

  const summaryRef = useLatestRef(useLabSummary());
  const { setLabBypass } = usePlayerActions();

  // The store starts bypassed only over settings an earlier visit left on.
  // Read off the store itself, since hydration renders the server's snapshot.
  const store = useMusicPlayerStore();
  const leftOffRef = useRef(false);
  useEffect(() => {
    leftOffRef.current = store.getSnapshot().lab.bypass;
  }, [store]);
  useEffect(() => {
    if (!isPlaying || !leftOffRef.current) return;
    leftOffRef.current = false;
    if (!bypassed) return;
    toast(`${summaryRef.current}. Left off since you were last here.`, {
      id: LAB_TOAST,
      action: { label: "Turn on", onClick: () => setLabBypass(false) },
    });
  }, [isPlaying, bypassed, setLabBypass, summaryRef]);

  const owner = current ? `${current.ownerType}:${current.ownerId}` : null;
  /** What the Lab was turned on over; null once its carrying on was mentioned. */
  const tunedOnRef = useRef<{ owner: string | null } | null>(null);
  const wasAlteringRef = useRef(false);
  useEffect(() => {
    if (altering && !wasAlteringRef.current) tunedOnRef.current = { owner };
    wasAlteringRef.current = altering;
    if (!altering || owner === null || !tunedOnRef.current) return;
    if (tunedOnRef.current.owner === null) tunedOnRef.current = { owner };
    if (tunedOnRef.current.owner === owner) return;
    tunedOnRef.current = null;
    toast(`${summaryRef.current}. Keep it for this track too?`, {
      id: LAB_TOAST,
      action: { label: "Turn off", onClick: () => setLabBypass(true) },
    });
  }, [altering, owner, setLabBypass, summaryRef]);

  return null;
}
