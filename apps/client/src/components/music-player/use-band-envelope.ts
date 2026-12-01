"use client";

import { useMusicPlayerStore } from "@/components/music-player/player-hooks";
import { useTrackAudioMeasure } from "@/components/track-audio/measures";
import {
  BAND_ENVELOPE_BANDS,
  bandEnvelopeToDitherBands,
  decodeBandEnvelope,
  sampleBandEnvelope,
  type BandEnvelope,
  type DecodedBandEnvelope,
} from "@workspace/dsp/band-envelope";
import { useMemo } from "react";

/**
 * Fetches and decodes the pre-computed 5-band visualiser envelope for a track
 * audio version only when `enabled` (typically when Web Audio is bypassed on
 * touch devices so lock-screen playback survives). Returns `null` on desktop
 * routed playback or until the measure arrives.
 */
export function useBandEnvelope(
  trackAudioId: number | null,
  enabled: boolean
): DecodedBandEnvelope | null {
  const raw = useTrackAudioMeasure<BandEnvelope>(
    enabled ? trackAudioId : null,
    "bandEnvelope"
  );
  return useMemo(() => decodeBandEnvelope(raw), [raw]);
}

/**
 * Returns a `MastheadDither` `sampleBands` callback driven by the pre-computed
 * 5-band envelope at the current playback time, or `null` when disabled or not
 * yet loaded.
 */
export function useDitherBandSampler(
  trackAudioId: number | null,
  enabled: boolean
): (() => { bass: number; mid: number; high: number } | null) | null {
  const { getProgress } = useMusicPlayerStore();
  const envelope = useBandEnvelope(trackAudioId, enabled);

  return useMemo(() => {
    if (!envelope) return null;
    const buf = new Float32Array(BAND_ENVELOPE_BANDS);
    return () =>
      sampleBandEnvelope(envelope, getProgress(), buf)
        ? bandEnvelopeToDitherBands(buf)
        : null;
  }, [envelope, getProgress]);
}
