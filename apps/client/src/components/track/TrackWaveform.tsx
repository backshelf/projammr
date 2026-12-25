"use client";

import { useNowPlayingOpen } from "@/components/music-player/now-playing-context";
import {
  useCurrentAssetId,
  useDuration,
  useMusicPlayerStore,
  usePlayerActions,
  useProgressFrames,
  writeAttribute,
  writeText,
} from "@/components/music-player/player-hooks";
import { progressReadout } from "@/components/music-player/scrub-math";
import { MusicPlayerTrack } from "@/components/music-player/types";
import {
  applyTimelineHover,
  TimelineHoverGhost,
} from "@/components/track-audio/TimelineHoverGhost";
import {
  useTimelineScrub,
  type TimelineDrag,
} from "@/components/track-audio/use-timeline-scrub";
import { seekStep } from "@/lib/policies/playback";
import { usePlaybackPolicy, useVisualsPolicy } from "@/lib/policies/provider";
import { useFormat } from "@workspace/ui/components/format-provider";
import {
  playedBars,
  WaveBars,
  WaveMarks,
  WaveStack,
  waveSurface,
  type CommentMark,
  type WaveSize,
} from "@workspace/ui/components/waveform";
import { observeDebouncedResize } from "@workspace/ui/lib/resize-observer";
import { cn } from "@workspace/ui/lib/utils";
import { barCountFor, toBars } from "@workspace/ui/lib/waveform-bars";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from "react";

/** Marks the element whose width is the track's length, in either state. */
export const WAVE_SURFACE = "data-wave-surface";

const NO_PEAKS: number[] = [];

/** The two series a wave draws — the played one in front, a compared one
 *  behind — against the one ceiling they share. */
type WaveSeries = {
  peaks: number[];
  comparePeaks: number[];
  scale: number | undefined;
};

function WaveHoverGhost({
  ghostRef,
  pillRef,
  dragPos,
}: {
  ghostRef: RefObject<HTMLDivElement | null>;
  pillRef: RefObject<HTMLSpanElement | null>;
  dragPos: TimelineDrag | null;
}) {
  return (
    <TimelineHoverGhost
      ghostRef={ghostRef}
      pillRef={pillRef}
      dragPos={dragPos}
      className="inset-x-2 inset-y-0"
    />
  );
}

/** Resamples the peaks to however many bars the wave's own width can hold,
 *  observed via ResizeObserver, so a narrow phone wave draws fewer,
 *  still-legible bars instead of compressing 160 fixed-width ones into a
 *  solid block. */
function useWaveBars<T extends HTMLElement>({
  peaks,
  comparePeaks,
  scale,
}: WaveSeries) {
  const ref = useRef<T>(null);
  const { waveformDetail } = useVisualsPolicy();
  const [width, setWidth] = useState(Infinity);
  const count = barCountFor(width, waveformDetail);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    return observeDebouncedResize(el, ({ width: nextWidth }) => {
      if (nextWidth > 0) setWidth(nextWidth);
    });
  }, []);
  const bars = useMemo(
    () => toBars(peaks, count, scale),
    [peaks, count, scale]
  );
  const compareBars = useMemo(
    () => toBars(comparePeaks, count, scale),
    [comparePeaks, count, scale]
  );
  return {
    ref,
    bars,
    compareBars,
    width: Number.isFinite(width) ? width : undefined,
  };
}

function ActiveWave({
  series,
  size,
  durationSeconds,
  commentMarks,
  onMarkerClick,
  showClock,
}: {
  series: WaveSeries;
  size: WaveSize;
  durationSeconds: number;
  commentMarks: CommentMark[];
  onMarkerClick?: (ids: number[]) => void;
  showClock: boolean;
}) {
  const duration = useDuration();
  const { getProgress } = useMusicPlayerStore();
  const { seek } = usePlayerActions();
  const playback = usePlaybackPolicy();
  const covered = useNowPlayingOpen();

  const {
    ref: waveRef,
    bars,
    compareBars,
    width,
  } = useWaveBars<HTMLDivElement>(series);
  const leadRef = useRef<HTMLSpanElement>(null);
  const trailRef = useRef<HTMLSpanElement>(null);
  const { playerTime } = useFormat();

  const effectiveDuration = duration || durationSeconds;

  const hoverGhostRef = useRef<HTMLDivElement>(null);
  const hoverPillRef = useRef<HTMLSpanElement>(null);

  const { dragPos, surfaceProps } = useTimelineScrub({
    durationSeconds: effectiveDuration,
    onSeek: seek,
    surfaceRef: waveRef,
    onHoverFrame: (hover) =>
      applyTimelineHover(
        { ghost: hoverGhostRef.current, pill: hoverPillRef.current },
        hover
      ),
  });

  useProgressFrames((seconds) => {
    const readout = progressReadout(
      dragPos?.seconds ?? seconds,
      effectiveDuration,
      playerTime
    );
    const wave = waveRef.current;
    const played = playedBars(readout.fraction, bars.length);
    if (wave && wave.style.getPropertyValue("--played") !== played)
      wave.style.setProperty("--played", played);
    writeAttribute(wave, "aria-valuenow", String(Math.round(readout.position)));
    writeAttribute(wave, "aria-valuetext", readout.valueText);
    writeText(leadRef.current, readout.lead);
    writeText(trailRef.current, readout.trail);
  }, !covered);
  const seekBy = (seconds: number) =>
    seek(Math.max(0, Math.min(effectiveDuration, getProgress() + seconds)));

  const handleSeekKeys = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!effectiveDuration) return;
    const step = seekStep(playback, event.shiftKey);

    if (event.key === "ArrowRight" || event.key === "ArrowUp") seekBy(step);
    else if (event.key === "ArrowLeft" || event.key === "ArrowDown")
      seekBy(-step);
    else if (event.key === "Home") seek(0);
    else if (event.key === "End") seek(effectiveDuration);
    else return;

    event.preventDefault();
  };

  const initialSeconds = !covered && effectiveDuration > 0 ? getProgress() : 0;
  const initialReadout = progressReadout(
    initialSeconds,
    effectiveDuration,
    playerTime
  );

  return (
    <div>
      <div className={"relative min-w-0 flex-1"}>
        <WaveMarks
          marks={commentMarks}
          duration={effectiveDuration}
          width={width}
          onMarkerClick={onMarkerClick}
        />
        <WaveStack compareBars={compareBars} size={size}>
          <div
            ref={waveRef}
            {...{ [WAVE_SURFACE]: "" }}
            className={cn(waveSurface(size), "touch-pan-y select-none")}
            role={"slider"}
            tabIndex={0}
            aria-label={"Seek"}
            aria-valuemin={0}
            aria-valuemax={Math.max(0, Math.round(effectiveDuration))}
            aria-valuenow={Math.round(initialReadout.position)}
            aria-valuetext={initialReadout.valueText}
            {...surfaceProps}
            onKeyDown={handleSeekKeys}
          >
            <WaveBars bars={bars} />
          </div>
          <WaveHoverGhost
            ghostRef={hoverGhostRef}
            pillRef={hoverPillRef}
            dragPos={dragPos}
          />
        </WaveStack>
      </div>
      {showClock && effectiveDuration > 0 && (
        <WaveClock
          readout={initialReadout}
          leadRef={leadRef}
          trailRef={trailRef}
        />
      )}
    </div>
  );
}

/** The two times under a wave. An idle wave shows them too, at the start and
 *  the full length, so pressing Play does not push the page down. */
function WaveClock({
  readout,
  leadRef,
  trailRef,
}: {
  readout: { lead: string; trail: string };
  leadRef?: RefObject<HTMLSpanElement | null>;
  trailRef?: RefObject<HTMLSpanElement | null>;
}) {
  return (
    <div
      className={
        "mt-1 flex justify-between text-micro text-ink-soft tabular-nums"
      }
    >
      <span ref={leadRef}>{readout.lead}</span>
      <span ref={trailRef}>{readout.trail}</span>
    </div>
  );
}

function IdleWave({
  series,
  size,
  durationSeconds,
  commentMarks,
  onMarkerClick,
  playerTrack,
  onPlay,
  showClock,
}: {
  series: WaveSeries;
  size: WaveSize;
  durationSeconds: number;
  commentMarks: CommentMark[];
  onMarkerClick?: (ids: number[]) => void;
  playerTrack: MusicPlayerTrack;
  onPlay?: (seconds?: number) => void;
  showClock: boolean;
}) {
  const { playAt } = usePlayerActions();
  const { playerTime } = useFormat();
  const {
    ref: waveRef,
    bars,
    compareBars,
    width,
  } = useWaveBars<HTMLButtonElement>(series);

  const effectiveDuration = durationSeconds;
  const hoverGhostRef = useRef<HTMLDivElement>(null);
  const hoverPillRef = useRef<HTMLSpanElement>(null);

  const { dragPos, surfaceProps } = useTimelineScrub({
    durationSeconds: effectiveDuration,
    surfaceRef: waveRef,
    onSeek: (seconds) => {
      if (onPlay) {
        onPlay(seconds);
      } else {
        playAt(playerTrack, seconds);
      }
    },
    onHoverFrame: (hover) =>
      applyTimelineHover(
        { ghost: hoverGhostRef.current, pill: hoverPillRef.current },
        hover
      ),
  });

  return (
    <div>
      <div className={"relative min-w-0 flex-1"}>
        <WaveMarks
          marks={commentMarks}
          duration={effectiveDuration}
          width={width}
          onMarkerClick={onMarkerClick}
        />
        <WaveStack compareBars={compareBars} size={size}>
          <button
            ref={waveRef}
            {...{ [WAVE_SURFACE]: "" }}
            type={"button"}
            className={cn(waveSurface(size), "touch-pan-y select-none")}
            // A dedicated "Play {title}" control sits beside this wave wherever
            // both are mounted (TrackAudioSection), so this one names itself as
            // the wave while still saying what pressing it does.
            aria-label={`Play ${playerTrack.title} from the waveform`}
            {...surfaceProps}
          >
            <WaveBars bars={bars} />
          </button>
          <WaveHoverGhost
            ghostRef={hoverGhostRef}
            pillRef={hoverPillRef}
            dragPos={dragPos}
          />
        </WaveStack>
      </div>
      {showClock && effectiveDuration > 0 && (
        <WaveClock
          readout={progressReadout(0, effectiveDuration, playerTime)}
        />
      )}
    </div>
  );
}

/**
 * The player's wave for one track audio: `@workspace/ui`'s wave parts around
 * a seek slider while its asset is the one playing, or a seek-and-play button
 * while it is not. Both states render comment pins, touch-drag scrubbing, and
 * `fine:` hover ghost playhead & timecode pills.
 */
export function TrackWaveform({
  assetId,
  playerTrack,
  peaks,
  comparePeaks = NO_PEAKS,
  scale,
  durationSeconds = 0,
  commentMarks = [],
  onMarkerClick,
  onPlay,
  size = "md",
  showClock = true,
}: {
  assetId: number;
  playerTrack: MusicPlayerTrack;
  /** The series the playhead runs along. */
  peaks: number[];
  /** A second version drawn behind, for an A/B comparison. */
  comparePeaks?: number[];
  /** The ceiling both series are drawn against; defaults to `peaks`' own. */
  scale?: number;
  /** Total duration in seconds for accurate idle pin placement & click-to-seek. */
  durationSeconds?: number;
  commentMarks?: CommentMark[];
  onMarkerClick?: (ids: number[]) => void;
  /** What starting playback from an idle wave means, where the track belongs
   *  to a queue rather than standing alone. Receives the tapped timestamp. */
  onPlay?: (seconds?: number) => void;
  size?: WaveSize;
  /** The elapsed and remaining times under the wave. Off where the caller
   *  shows its own readout beside the wave. */
  showClock?: boolean;
}) {
  const currentAssetId = useCurrentAssetId();
  const series = useMemo(
    () => ({ peaks, comparePeaks, scale }),
    [peaks, comparePeaks, scale]
  );

  if (currentAssetId === assetId) {
    return (
      <ActiveWave
        series={series}
        size={size}
        durationSeconds={durationSeconds}
        commentMarks={commentMarks}
        onMarkerClick={onMarkerClick}
        showClock={showClock}
      />
    );
  }

  return (
    <IdleWave
      series={series}
      size={size}
      durationSeconds={durationSeconds}
      commentMarks={commentMarks}
      onMarkerClick={onMarkerClick}
      playerTrack={playerTrack}
      onPlay={onPlay}
      showClock={showClock}
    />
  );
}
