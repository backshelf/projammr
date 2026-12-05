"use client";

import {
  useCurrentTrack,
  useLabSettings,
  usePlayerActions,
} from "@/components/music-player/player-hooks";
import { useTrackAudioMeasure } from "@/components/track-audio/measures";
import { matchEqGains } from "@workspace/dsp/match-eq";
import type { Spectrum } from "@workspace/dsp/spectrum";
import { useEffect } from "react";

/**
 * Keeps the engine's Match EQ curve synced with the active reference and
 * current version for the lifetime of the player, independent of whether the
 * Lab panel is open. Clears any prior curve immediately when the playing
 * version changes before its spectrum arrives so a stale curve never shapes
 * the wrong version.
 */
export function MatchEqSync() {
  const { auditions } = useLabSettings();
  const current = useCurrentTrack();
  const { setEqCurve } = usePlayerActions();

  const matchEq = auditions.matchEq;
  const currentAudioId = current?.trackAudio?.id ?? null;
  const active =
    matchEq !== null &&
    current !== null &&
    currentAudioId !== null &&
    currentAudioId !== matchEq.audioId &&
    current.ownerType === matchEq.ownerType &&
    current.ownerId === matchEq.ownerId;

  const mySpectrum = useTrackAudioMeasure<Spectrum>(
    active ? currentAudioId : null,
    "spectrum"
  );
  const refSpectrum = useTrackAudioMeasure<Spectrum>(
    active ? matchEq.audioId : null,
    "spectrum"
  );

  useEffect(() => {
    if (active && refSpectrum && mySpectrum) {
      setEqCurve(matchEqGains(refSpectrum, mySpectrum));
    } else {
      setEqCurve(null);
    }
  }, [active, refSpectrum, mySpectrum, setEqCurve]);

  return null;
}
