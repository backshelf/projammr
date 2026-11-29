"use client";

import {
  playbackState,
  type PlaybackOwner,
} from "@/components/art/playing-light";
import {
  PlayerStoreContext,
  useAnalyser,
  useAnalysis,
  useCurrentTrack,
  useIsPlaying,
  useRouted,
} from "@/components/music-player/player-hooks";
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

  const ownerPlaying = playbackState(current, isPlaying, owner) === "playing";
  // Request Web Audio routing once this page's own record is actively playing
  // on desktop (a no-op on coarse pointers so phones keep lock-screen playback).
  useAnalysis(ownerPlaying);

  return (
    <MastheadDither
      imageUrl={imageUrl}
      analyser={routed ? analyser : null}
      playing={ownerPlaying}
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
