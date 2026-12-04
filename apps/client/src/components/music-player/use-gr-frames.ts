"use client";

import { useMusicPlayerStore } from "@/components/music-player/player-hooks";
import { useLatestRef } from "@workspace/ui/hooks/use-latest-ref";
import { useEffect } from "react";

/**
 * Runs `draw` once per display frame with the compressor's latest gain
 * reduction, in dB (0 at rest, positive while it works), for a reader that
 * paints the DOM directly instead of re-rendering at 60 fps — the rack's
 * {@link GrMeter}. Only the Lab's `"player"`-role processor ever posts a `gr`
 * frame, so this simply has nothing to draw while `active` is false; the loop
 * still keeps running until `draw` reports the needle has settled, the same
 * shape as {@link useSideFrames}.
 */
/** Cap GR meter DOM repaints to ~30 fps so 60–120 Hz displays avoid redundant work. */
const MIN_FRAME_MS = 33;

export function useGrFrames(
  active: boolean,
  draw: (db: number, dtMs: number, active: boolean) => boolean | void
): void {
  const subscribe = useMusicPlayerStore().subscribeGr;
  const drawRef = useLatestRef(draw);

  useEffect(() => {
    let latest = 0;
    const unsubscribe = active
      ? subscribe((db) => {
          latest = db;
        })
      : () => {};

    let frame = 0;
    let stopped = false;
    let lastDraw = performance.now();
    let hasDrawn = false;

    const tick = (now: number) => {
      frame = 0;
      if (stopped || document.hidden) return;
      const elapsed = now - lastDraw;
      if (hasDrawn && elapsed < MIN_FRAME_MS) {
        frame = requestAnimationFrame(tick);
        return;
      }
      hasDrawn = true;
      lastDraw = now;
      const dt = Math.min(100, Math.max(0, elapsed));
      const keepGoing = drawRef.current(active ? latest : 0, dt, active);
      if (active || keepGoing !== false) frame = requestAnimationFrame(tick);
    };

    const schedule = () => {
      if (!stopped && !document.hidden && !frame) {
        lastDraw = performance.now();
        frame = requestAnimationFrame(tick);
      }
    };
    const onVisibility = () => {
      if (document.hidden) {
        if (frame) {
          cancelAnimationFrame(frame);
          frame = 0;
        }
      } else {
        schedule();
      }
    };

    document.addEventListener("visibilitychange", onVisibility);
    schedule();

    return () => {
      stopped = true;
      document.removeEventListener("visibilitychange", onVisibility);
      unsubscribe();
      if (frame) cancelAnimationFrame(frame);
    };
  }, [active, subscribe, drawRef]);
}
