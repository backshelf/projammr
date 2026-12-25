import type { CompareState } from "@/components/music-player/player-store";
import type { MusicPlayerTrack } from "@/components/music-player/types";
import type { PlayerSide } from "@/lib/dsp/processor-protocol";
import type { TrackAudioDiff } from "@workspace/api/api";
import type { CommentMark } from "@workspace/ui/components/waveform";

/**
 * The side a meter shows as what is heard. A ready comparison reads each
 * source before its chain, so a loudness-matched A/B still shows the two
 * masters' real difference; the live Lab without one reads its output,
 * `"mix"`, since that is what the listener hears; plain playback reads the
 * element's own tap.
 */
export function audibleSide(
  compare: Pick<CompareState, "active" | "phase"> | null,
  labLive: boolean
): PlayerSide {
  if (compare?.phase === "ready") return compare.active;
  return labLive ? "mix" : "a";
}

/** Whether a comparison is on its B side, so B sounds in the loaded track's place. */
export const hearsCompared = (
  compare: Pick<CompareState, "active" | "phase"> | null
) => compare?.phase === "ready" && compare.active === "b";

/**
 * The track as it sounds: `current`, at the compared version while B is
 * heard. Whatever names a version, or draws one, reads this.
 */
export function heardTrack(
  current: MusicPlayerTrack | null,
  compare: Pick<CompareState, "active" | "phase" | "b"> | null
): MusicPlayerTrack | null {
  if (!current || !compare || !hearsCompared(compare)) return current;
  const { asset, trackAudio } = compare.b;
  return { ...current, asset, trackAudio };
}

/** Seconds B plays ahead of A by the pair's diff; 0 when the two did not align. */
export function compareOffsetSeconds(diff: TrackAudioDiff | null): number {
  if (!diff?.aligned || diff.offsetMs == null) return 0;
  return diff.offsetMs / 1000;
}

/**
 * How far the heard version's own time is ahead of the player's clock, which
 * is side A's throughout a comparison.
 */
export const heardOffsetSeconds = (
  compare: Pick<CompareState, "active" | "phase" | "diff"> | null
) =>
  compare && hearsCompared(compare) ? compareOffsetSeconds(compare.diff) : 0;

/** Comment pins of the heard version, placed on the player's clock. */
export const marksOnPlayerClock = (
  marks: CommentMark[],
  offsetSeconds: number
): CommentMark[] =>
  offsetSeconds === 0
    ? marks
    : marks.map((mark) => ({
        ...mark,
        positionMs: Math.max(0, mark.positionMs - offsetSeconds * 1000),
      }));

/** The other source of a ready comparison, drawn faintly behind the audible one. */
export function comparedSide(
  compare: Pick<CompareState, "active" | "phase"> | null
): PlayerSide | null {
  if (compare?.phase !== "ready") return null;
  return compare.active === "a" ? "b" : "a";
}
