import { describe, expect, it } from "bun:test";
import {
  clampPosition,
  keyboardSeek,
  progressReadout,
} from "@/components/music-player/scrub-math";
import { DEFAULT_PLAYBACK, seekStep } from "@/lib/policies/playback";

const DURATION = 200;

describe("scrub-math", () => {
  it("clampPosition maps ratio to seconds, clamps out-of-bounds, and returns 0 when duration is 0", () => {
    expect(clampPosition(0.25, DURATION)).toBe(50);
    expect(clampPosition(-0.4, DURATION)).toBe(0);
    expect(clampPosition(1.8, DURATION)).toBe(DURATION);
    expect(clampPosition(0.5, 0)).toBe(0);
  });

  it("keyboardSeek steps by policy small/large/custom increments and clamps at both ends", () => {
    const small = seekStep(DEFAULT_PLAYBACK, false);
    const large = seekStep(DEFAULT_PLAYBACK, true);
    const custom = seekStep(
      { ...DEFAULT_PLAYBACK, seekSmallSeconds: 2, seekLargeSeconds: 60 },
      true
    );

    expect(keyboardSeek("ArrowRight", 100, DURATION, small)).toBe(105);
    expect(keyboardSeek("ArrowLeft", 100, DURATION, small)).toBe(95);
    expect(keyboardSeek("ArrowRight", 100, DURATION, large)).toBe(130);
    expect(keyboardSeek("ArrowLeft", 100, DURATION, large)).toBe(70);
    expect(keyboardSeek("ArrowLeft", 100, DURATION, custom)).toBe(40);
    expect(keyboardSeek("ArrowLeft", 2, DURATION, small)).toBe(0);
    expect(keyboardSeek("ArrowRight", DURATION - 2, DURATION, large)).toBe(
      DURATION
    );
  });

  it("keyboardSeek jumps on Home/End and ignores unhandled keys", () => {
    const small = seekStep(DEFAULT_PLAYBACK, false);
    expect(keyboardSeek("Home", 100, DURATION, small)).toBe(0);
    expect(keyboardSeek("End", 100, DURATION, small)).toBe(DURATION);
    expect(keyboardSeek("Tab", 100, DURATION, small)).toBeNull();
    expect(keyboardSeek("ArrowUp", 100, DURATION, small)).toBeNull();
  });

  it("progressReadout formats elapsed-remaining, elapsed-total, and remaining modes and clamps past end", () => {
    expect(progressReadout(50, DURATION, "elapsed-remaining")).toEqual({
      position: 50,
      fraction: 0.25,
      lead: "0:50",
      trail: "-2:30",
      valueText: "0:50 of 3:20",
    });
    expect(
      progressReadout(DURATION + 0.4, DURATION, "elapsed-remaining")
    ).toEqual({
      position: DURATION,
      fraction: 1,
      lead: "3:20",
      trail: "-0:00",
      valueText: "3:20 of 3:20",
    });

    const total = progressReadout(50, DURATION, "elapsed-total");
    expect([total.lead, total.trail]).toEqual(["0:50", "3:20"]);

    const remaining = progressReadout(50, DURATION, "remaining");
    expect([remaining.lead, remaining.trail]).toEqual(["-2:30", "3:20"]);
  });

  it("progressReadout renders placeholders whenever duration is unknown", () => {
    expect(progressReadout(12, 0, "elapsed-remaining")).toEqual({
      position: 12,
      fraction: 0,
      lead: "0:12",
      trail: "--:--",
      valueText: "0:12",
    });
    const total = progressReadout(12, 0, "elapsed-total");
    expect([total.lead, total.trail]).toEqual(["0:12", "--:--"]);
    const left = progressReadout(12, 0, "remaining");
    expect([left.lead, left.trail]).toEqual(["--:--", "--:--"]);
  });
});
