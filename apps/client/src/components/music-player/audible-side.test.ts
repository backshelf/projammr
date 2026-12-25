import { describe, expect, it } from "bun:test";
import type { TrackAudioDiff } from "@workspace/api/api";
import { partial } from "@workspace/test/fixture";
import {
  audibleSide,
  comparedSide,
  heardOffsetSeconds,
  heardTrack,
  marksOnPlayerClock,
} from "./audible-side";
import type { MusicPlayerTrack } from "./types";

const version = (id: number, n: number): MusicPlayerTrack => ({
  title: n === 2 ? "Midnight" : undefined,
  asset: { id, name: `v${n}.wav`, assetPath: `./v${n}` },
  ownerType: "track",
  ownerId: 1,
  trackAudio: { id: id * 10, version: n, isPrimary: n === 2, lufs: -n },
});

describe("the heard track", () => {
  const a = version(1, 2);
  const b = version(2, 1);
  const diff = partial<TrackAudioDiff>({ aligned: true, offsetMs: 1500 });

  it("is the compared version, under the loaded track's own name, only while B sounds", () => {
    expect(heardTrack(a, null)).toBe(a);
    expect(heardTrack(a, { b, active: "a", phase: "ready" })).toBe(a);
    expect(heardTrack(a, { b, active: "b", phase: "preparing" })).toBe(a);
    expect(heardTrack(a, { b, active: "b", phase: "ready" })).toEqual({
      ...a,
      asset: b.asset,
      trackAudio: b.trackAudio,
    });
  });

  it("puts B's comments where they are heard on A's clock", () => {
    const marks = [{ id: 1, positionMs: 4000 }] as Parameters<
      typeof marksOnPlayerClock
    >[0];
    const onB = heardOffsetSeconds({ active: "b", phase: "ready", diff });
    expect(marksOnPlayerClock(marks, onB)[0]?.positionMs).toBe(2500);
    expect(heardOffsetSeconds({ active: "a", phase: "ready", diff })).toBe(0);
  });
});

describe("audible-side", () => {
  it("routes metering to the active compare side when ready, mix when Lab runs, else side a", () => {
    expect(audibleSide({ active: "b", phase: "ready" }, true)).toBe("b");
    expect(audibleSide({ active: "a", phase: "ready" }, true)).toBe("a");
    expect(audibleSide(null, true)).toBe("mix");
    expect(audibleSide({ active: "a", phase: "preparing" }, true)).toBe("mix");
    expect(audibleSide(null, false)).toBe("a");
    expect(audibleSide({ active: "a", phase: "preparing" }, false)).toBe("a");
  });

  it("returns the unheard compare side only while comparison is ready", () => {
    expect(comparedSide({ active: "a", phase: "ready" })).toBe("b");
    expect(comparedSide({ active: "b", phase: "ready" })).toBe("a");
    expect(comparedSide({ active: "a", phase: "preparing" })).toBeNull();
    expect(comparedSide(null)).toBeNull();
  });
});
