import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";

mock.module("server-only", () => ({}));
const { TrackBpm, TrackKey } = await import("./columns");

afterEach(cleanup);

const nothing = {
  key: null,
  keyTonic: null,
  keyScale: null,
  detectedKey: null,
  bpm: null,
  detectedBpm: null,
};
const text = (node: React.ReactNode) =>
  render(<p>{node}</p>).container.textContent;

describe("a listed track's key and tempo", () => {
  it("shows the detected ones, marked as such, when the track has none of its own", () => {
    const heard = { ...nothing, detectedKey: "F♯ minor", detectedBpm: 123.2 };
    expect(text(<TrackKey row={heard} />)).toMatch(
      /^F[♯#] minor \(detected\)$/i
    );
    expect(text(<TrackBpm row={heard} />)).toMatch(/^123.* \(detected\)$/);
  });

  it("prefers the track's own over the detected ones", () => {
    const own = {
      key: "A Major",
      keyTonic: "A",
      keyScale: "Major",
      detectedKey: "F♯ minor",
      bpm: "98",
      detectedBpm: 196,
    };
    expect(text(<TrackKey row={own} />)).toMatch(/^A major$/i);
    expect(text(<TrackBpm row={own} />)).toMatch(/^98/);
    expect(text(<TrackBpm row={own} />)).not.toContain("detected");
    expect(text(<TrackBpm row={own} unit />)).toBe("98 BPM");
  });

  it("shows nothing when nothing is known", () => {
    expect(text(<TrackKey row={nothing} />)).toBe("");
    expect(text(<TrackBpm row={nothing} />)).toBe("");
  });
});
