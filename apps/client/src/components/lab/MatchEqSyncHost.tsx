"use client";

import {
  useLabAuditions,
  usePlayerActions,
} from "@/components/music-player/player-hooks";
import dynamic from "next/dynamic";
import { useEffect, useRef } from "react";

const LazyMatchEqSync = dynamic(
  () => import("./MatchEqSync").then((mod) => mod.MatchEqSync),
  { ssr: false }
);

/**
 * Loads `MatchEqSync` (and `@workspace/dsp/match-eq`) only when a Match EQ
 * reference is active, keeping Match EQ out of initial page hydration while
 * staying mounted across route changes and version switches whenever a
 * reference is set. Clears any active EQ curve when the reference returns to
 * null.
 */
export function MatchEqSyncHost() {
  const { matchEq } = useLabAuditions();
  const { setEqCurve } = usePlayerActions();
  const hadMatchEqRef = useRef(false);

  useEffect(() => {
    if (matchEq !== null) {
      hadMatchEqRef.current = true;
    } else if (hadMatchEqRef.current) {
      hadMatchEqRef.current = false;
      setEqCurve(null);
    }
  }, [matchEq, setEqCurve]);

  return matchEq !== null ? <LazyMatchEqSync /> : null;
}
