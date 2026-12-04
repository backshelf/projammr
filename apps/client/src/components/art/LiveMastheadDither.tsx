"use client";

import {
  playbackState,
  type PlaybackOwner,
} from "@/components/art/playing-light";
import { useNowPlayingOpen } from "@/components/music-player/now-playing-context";
import {
  PlayerStoreContext,
  useAnalyser,
  useAnalysis,
  useCurrentTrack,
  useIsPlaying,
  useRouted,
} from "@/components/music-player/player-hooks";
import { useDitherBandSampler } from "@/components/music-player/use-band-envelope";
import { MastheadDither } from "@workspace/ui/components/masthead-dither";
import { use } from "react";

function LiveMastheadDitherBound({
  imageUrl,
  owner,
}: {
  imageUrl: string | null;
  owner: PlaybackOwner;
}) {
  const current = useCurrentTrack();
  const isPlaying = useIsPlaying();
  const routed = useRouted();
  const analyser = useAnalyser();
  const covered = useNowPlayingOpen();

  const ownerPlaying = playbackState(current, isPlaying, owner) === "playing";
  // Request Web Audio routing once this page's own record is actively playing
  // on desktop (a no-op on coarse pointers so phones keep lock-screen playback).
  useAnalysis(ownerPlaying);
  const sampleBands = useDitherBandSampler(
    current?.trackAudio?.id ?? null,
    ownerPlaying && !routed && !covered
  );

  return (
    <MastheadDither
      imageUrl={imageUrl}
      analyser={routed ? analyser : null}
      sampleBands={routed ? null : sampleBands}
      playing={ownerPlaying}
      active={!covered}
    />
  );
}

/**
 * Masthead glyph-dither wired to the live music player when the page has a
 * playback owner and a surrounding `MusicPlayerProvider`. Falls back to the
 * static cover-sampled halftone when outside a player context (e.g. unit tests
 * or non-playable pages).
 */
export function LiveMastheadDither({
  imageUrl,
  playing,
}: {
  imageUrl: string | null;
  playing?: PlaybackOwner;
}) {
  const store = use(PlayerStoreContext);
  if (!store || !playing) {
    return <MastheadDither imageUrl={imageUrl} />;
  }
  return <LiveMastheadDitherBound imageUrl={imageUrl} owner={playing} />;
}
