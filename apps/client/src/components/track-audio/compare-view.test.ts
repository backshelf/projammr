import { describe, expect, it } from "bun:test";
import type { MusicPlayerTrack } from "@/components/music-player/types";
import type { TrackAudioDiff } from "@workspace/api/api";
import {
  compareControlsView,
  compareStripProps,
  unmatchedCompareLine,
} from "./compare-view";

const b = {
  title: "Take",
  asset: { id: 2, name: "take-v4.wav", assetPath: "a/take-v4.wav" },
  ownerId: 1,
  ownerType: "track",
  trackAudio: { id: 12, version: 4, isPrimary: false, lufs: -10 },
} as MusicPlayerTrack;

const diff: TrackAudioDiff = {
  fromId: 11,
  toId: 12,
  aligned: true,
  offsetMs: 1500,
  change: [0, 0.5, 1],
  loudnessDelta: [],
  summary: {
    changedSeconds: 2,
    changedShare: 0.67,
    loudestChange: { startMs: 1000, endMs: 3000 },
  },
  analysisVersion: 2,
};

describe("compare-view", () => {
  it("maps preparing, ready, and unavailable compare phases to control views", () => {
    expect(
      compareControlsView(
        { phase: "preparing", reason: null, retryable: false },
        4,
        0.624
      )
    ).toEqual({
      kind: "preparing",
      label: "Preparing comparison",
      percent: 62,
      line: "Preparing comparison · v4 62%",
    });
    expect(
      compareControlsView(
        { phase: "ready", reason: null, retryable: false },
        4,
        1
      )
    ).toEqual({ kind: "ready" });
    expect(
      compareControlsView(
        {
          phase: "unavailable",
          reason: "This format cannot be decoded here",
          retryable: false,
        },
        4,
        0.3
      )
    ).toEqual({
      kind: "unavailable",
      line: "This format cannot be decoded here",
      retryable: false,
    });
    expect(
      compareControlsView(
        {
          phase: "unavailable",
          reason: "The file could not be downloaded",
          retryable: true,
        },
        4,
        0.3
      )
    ).toEqual({
      kind: "unavailable",
      line: "The file could not be downloaded",
      retryable: true,
    });
  });

  it("reports which side is louder and by how much when both LUFS exist, else falls back", () => {
    const versions = { a: 2, b: 1 };
    expect(unmatchedCompareLine(-12, -10, versions)).toBe(
      "Levels not matched · B v1 is +2.0 LU"
    );
    expect(unmatchedCompareLine(-10, -12, versions)).toBe(
      "Levels not matched · A v2 is +2.0 LU"
    );
    expect(unmatchedCompareLine(-12, null, versions)).toBe(
      "Levels not matched"
    );
    expect(unmatchedCompareLine(undefined, -10, versions)).toBe(
      "Levels not matched"
    );
  });

  it("builds compareStripProps for non-empty diffs and returns null when missing or empty", () => {
    expect(compareStripProps({ b, diff })).toEqual({
      label: "Change",
      vsVersion: 4,
      aligned: true,
      offsetMs: 1500,
      change: [0, 0.5, 1],
      loudnessDelta: [],
      summary: diff.summary,
    });
    expect(compareStripProps(null)).toBeNull();
    expect(compareStripProps({ b, diff: null })).toBeNull();
    expect(compareStripProps({ b, diff: { ...diff, change: [] } })).toBeNull();
  });
});
