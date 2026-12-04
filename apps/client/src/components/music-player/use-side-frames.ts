"use client";

import { useRouted } from "@/components/music-player/player-hooks";
import type { PlayerSide } from "@/lib/dsp/processor-protocol";
import { useLatestRef } from "@workspace/ui/hooks/use-latest-ref";
import { useEffect } from "react";

/** The newest frame per side: each source before any chain, and the Lab's output. */
export type Sides<T> = Record<PlayerSide, T | null>;

export type SideSubscribe<T> = (
  listener: (side: PlayerSide, frame: T) => void
) => () => void;

/**
 * Whether a side-frame subscription should be running: the caller wants
 * frames (`active`) and the engine is actually routed to produce any
 * (`routed`, gone from `analyser !== null` to its own snapshot field so a
 * reader never has to know what backs it).
 */
function isLive(active: boolean, routed: boolean): boolean {
  return active && routed;
}

/**
 * Runs `draw` once per display frame with the newest frame from each source,
 * for readers that paint the DOM directly instead of re-rendering at 60 fps.
 * While `active` is false the loop keeps going with empty sides until `draw`
 * returns `false`, so a needle can settle rather than freeze; it then stops
 * and costs nothing until `active` turns true again. The loop also stops
 * while the tab is hidden, which is when rAF stops anyway.
 *
 * A caller is only ever live while the player is measuring, which it does only
 * for a surface that asked (see `useAnalysis`). With nothing measuring there
 * are no frames to wait for, so the reader settles and stops rather than
 * spinning a frame loop on levels that will never arrive.
 */
/** Cap meter DOM repaints to ~30 fps so 60–120 Hz displays avoid redundant work. */
const MIN_FRAME_MS = 33;

export function useSideFrames<T>(
  subscribe: SideSubscribe<T>,
  active: boolean,
  draw: (sides: Sides<T>, dtMs: number, active: boolean) => boolean | void
): void {
  const routed = useRouted();
  const live = isLive(active, routed);
  const drawRef = useLatestRef(draw);

  useEffect(() => {
    const sides: Sides<T> = { a: null, b: null, mix: null };
    const unsubscribe = live
      ? subscribe((side, frame) => {
          sides[side] = frame;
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
      const dt = Math.min(100, Math.max(0, elapsed)); // a backgrounded tab resumes without a jump
      const keepGoing = drawRef.current(sides, dt, live);
      if (live || keepGoing !== false) frame = requestAnimationFrame(tick);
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
  }, [live, subscribe, drawRef]);
}
