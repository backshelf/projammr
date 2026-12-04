"use client";

import { loadCoverPalette, type PaletteColour } from "@/lib/cover-palette";
import {
  useAnalyser,
  useAnalysis,
  useCurrentTrack,
  useIsPlaying,
  useMusicPlayerStore,
  useRouted,
} from "@/components/music-player/player-hooks";
import { useBandEnvelope } from "@/components/music-player/use-band-envelope";
import {
  BANDS,
  bandLevels,
  configureAnalyser,
  drawField,
  fadeBlobs,
  restingBlobs,
  stepBlobs,
  type Theme,
} from "@/components/music-player/lava-field";
import { imageUrl } from "@/lib/utils";
import { sampleBandEnvelope } from "@workspace/dsp/band-envelope";
import { isCoarsePointer } from "@workspace/ui/hooks/use-coarse-pointer";
import { useReducedMotion } from "@workspace/ui/lib/motion";
import { useTheme } from "@/components/theme/AppThemeProvider";
import { useEffect, useMemo, useRef, useState } from "react";

/** The backing store's edge: small on purpose so smooth radial gradients upscale cleanly without a per-frame CSS blur pass. */
const SIZE = 64;

/**
 * The now-playing sheet's background: the cover's own colours as large, soft
 * blobs, each following a different frequency band of the playing audio. It
 * is the background's colour moving, not a chart. Pausing lets the blobs ease
 * back to rest over a couple of seconds and then holds that frame; under
 * reduced motion it is only ever the still resting frame; and it draws
 * nothing without a cover to sample.
 */
export function LavaField({ active = true }: { active?: boolean }) {
  // The field is the audio made visible, so opening the sheet is what asks
  // for analysis. The engine refuses Web Audio routing on a coarse pointer so
  // a phone keeps playing with the screen locked; in that case we fall back to
  // the server's pre-computed 5-band envelope sampled at `getProgress()`.
  useAnalysis();
  const routed = useRouted();
  const analyser = useAnalyser();
  const playing = useIsPlaying();
  const { getProgress } = useMusicPlayerStore();
  const reduced = useReducedMotion();
  const current = useCurrentTrack();
  const { resolvedTheme } = useTheme();
  const envelope = useBandEnvelope(
    current?.trackAudio?.id ?? null,
    active && !routed
  );
  const ref = useRef<HTMLCanvasElement>(null);
  // The blobs outlive any one animation loop so that play/pause, a theme
  // switch or a new palette carry on from where the field is rather than
  // snapping it back to rest.
  const [blobs] = useState(restingBlobs);
  const [loaded, setLoaded] = useState<{
    url: string;
    colours: PaletteColour[];
  } | null>(null);

  const cover = current?.cover ?? null;
  const url = imageUrl(cover, 64);
  // The palette lags a cover change until it loads; the cross-fade in
  // ArtField covers the gap, so rendering nothing for a beat is fine.
  const palette = useMemo(
    () => (loaded?.url === url ? loaded.colours : []),
    [loaded, url]
  );

  useEffect(() => {
    if (!url) return;
    let live = true;
    loadCoverPalette(url).then((colours) => {
      if (live) setLoaded({ url, colours });
    });
    return () => {
      live = false;
    };
  }, [url]);

  useEffect(() => {
    const ctx = ref.current?.getContext("2d");
    if (!ctx || palette.length === 0) return;

    const theme: Theme = resolvedTheme === "dark" ? "dark" : "light";
    const liveAnalyser = routed && analyser ? analyser : null;

    if (reduced || !active || (!liveAnalyser && !envelope)) {
      drawField(ctx, blobs, palette, SIZE, theme);
      return;
    }

    let data: Uint8Array<ArrayBuffer> | null = null;
    if (playing && liveAnalyser) {
      configureAnalyser(liveAnalyser);
      data = new Uint8Array(liveAnalyser.frequencyBinCount);
    }
    const levels = new Float32Array(BANDS.length);
    const minFrameMs = isCoarsePointer() ? 40 : 33;
    let frame = 0;
    let stopped = false;

    let lastT = performance.now();
    let lastDraw = -Infinity;
    const tick = (t: number) => {
      frame = 0;
      if (stopped || document.hidden) return;
      const dt = Math.max(0, t - lastT);
      lastT = t;
      let settled = false;
      if (playing && data && liveAnalyser) {
        liveAnalyser.getByteFrequencyData(data);
        bandLevels(data, levels);
        stepBlobs(blobs, levels, t, dt);
      } else if (
        playing &&
        envelope &&
        sampleBandEnvelope(envelope, getProgress(), levels)
      ) {
        stepBlobs(blobs, levels, t, dt);
      } else {
        settled = fadeBlobs(blobs, t, dt);
      }
      if (t - lastDraw >= minFrameMs || settled) {
        lastDraw = t;
        drawField(ctx, blobs, palette, SIZE, theme);
      }
      if (!settled) frame = requestAnimationFrame(tick);
    };

    const schedule = () => {
      if (!stopped && !document.hidden && !frame) {
        lastT = performance.now();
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
      if (frame) cancelAnimationFrame(frame);
    };
  }, [
    routed,
    analyser,
    envelope,
    playing,
    active,
    reduced,
    palette,
    resolvedTheme,
    blobs,
    getProgress,
  ]);

  if (!cover || palette.length === 0) return null;

  return (
    <canvas
      ref={ref}
      width={SIZE}
      height={SIZE}
      aria-hidden
      className={
        "miniplayer__field pointer-events-none absolute inset-0 -z-2 size-full"
      }
    />
  );
}
