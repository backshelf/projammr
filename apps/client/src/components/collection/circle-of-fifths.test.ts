import { describe, expect, it } from "bun:test";
import {
  beatSeconds,
  DEFAULT_CIRCLE_LAYOUT,
  keyDots,
  keyDotSpacing,
  keyLabels,
  pointOnCircle,
} from "./circle-of-fifths";

describe("keyLabels", () => {
  it("labels the spokes in the notation it is given", () => {
    const at = (notation: Parameters<typeof keyLabels>[0]) =>
      keyLabels(notation).map((spoke) => spoke.label);
    expect(at("sharps").slice(6, 8)).toEqual(["F♯", "C♯"]);
    expect(at("flats").slice(6, 8)).toEqual(["G♭", "D♭"]);
    expect(at("camelot").slice(0, 2)).toEqual(["8B", "9B"]);
    expect(at("openkey").slice(0, 2)).toEqual(["1d", "2d"]);
  });
});

describe("keyDots", () => {
  it("puts a major key on the outer ring and its relative minor on the inner ring at the same spoke", () => {
    const dots = keyDots([
      { id: 1, title: "C major track", key: "C major" },
      { id: 2, title: "A minor track", key: "A minor" },
    ]);
    const [major, minor] = dots;
    expect(major!.ring).toBe("outer");
    expect(minor!.ring).toBe("inner");
    expect(major!.x).toBeCloseTo(DEFAULT_CIRCLE_LAYOUT.cx, 5);
    expect(major!.x).toBeCloseTo(minor!.x, 5);
  });

  it("places a track keyed from its session, which spells the key its own way", () => {
    const dots = keyDots([
      { id: 1, title: "Scanned", key: "C Major" },
      { id: 2, title: "Scanned sharp", key: "C# Major" },
    ]);
    const [c, cSharp] = dots;
    expect(c).toMatchObject({ ring: "outer", trackId: 1 });
    expect(c!.x).toBeCloseTo(DEFAULT_CIRCLE_LAYOUT.cx, 5);
    expect(c!.y).toBeCloseTo(
      DEFAULT_CIRCLE_LAYOUT.cy - DEFAULT_CIRCLE_LAYOUT.outerR,
      5
    );
    expect(cSharp).toMatchObject(
      pointOnCircle(7, DEFAULT_CIRCLE_LAYOUT.outerR)
    );
  });

  it("drops a track with no recognisable key rather than crashing", () => {
    expect(keyDots([{ id: 1, title: "No key", key: "" }])).toEqual([]);
  });

  it("spreads overlapping tracks apart, keeping them nearer their own spoke than neighbours", () => {
    const tracks = Array.from({ length: 5 }, (_, i) => ({
      id: i,
      title: `Track ${i}`,
      key: "A minor",
    }));
    const dots = keyDots(tracks);
    expect(dots[0]!.x !== dots[1]!.x || dots[0]!.y !== dots[1]!.y).toBe(true);

    const { innerR } = DEFAULT_CIRCLE_LAYOUT;
    const own = pointOnCircle(0, innerR);
    const neighbours = [pointOnCircle(1, innerR), pointOnCircle(11, innerR)];
    const distance = (
      a: { x: number; y: number },
      b: { x: number; y: number }
    ) => Math.hypot(a.x - b.x, a.y - b.y);

    for (const dot of dots) {
      for (const neighbour of neighbours) {
        expect(distance(dot, own)).toBeLessThan(distance(dot, neighbour));
      }
    }
  });

  it("keeps every dot inside the drawing however many tracks share a key", () => {
    const tracks = Array.from({ length: 32 }, (_, i) => ({
      id: i,
      title: `Track ${i}`,
      key: "C major",
    }));

    for (const dot of keyDots(tracks)) {
      expect(dot.x).toBeGreaterThanOrEqual(0);
      expect(dot.x).toBeLessThanOrEqual(100);
      expect(dot.y).toBeGreaterThanOrEqual(0);
      expect(dot.y).toBeLessThanOrEqual(100);
    }
  });
});

describe("keyDotSpacing", () => {
  it("marks well-separated dots as spaced and flags clustered dots within 24px", () => {
    const separated = keyDots([
      { id: 1, title: "C major", key: "C major" },
      { id: 2, title: "F# major", key: "F# major" },
    ]);
    const separatedSpacing = keyDotSpacing(separated);
    expect(separatedSpacing.hasClustered).toBe(false);
    expect([...separatedSpacing.spacedIds]).toEqual([1, 2]);

    const clustered = keyDots([
      { id: 1, title: "Track A", key: "C major" },
      { id: 2, title: "Track B", key: "C major" },
      { id: 3, title: "Opposite", key: "F# major" },
    ]);
    const clusteredSpacing = keyDotSpacing(clustered);
    expect(clusteredSpacing.hasClustered).toBe(true);
    expect(clusteredSpacing.spacedIds.has(1)).toBe(false);
    expect(clusteredSpacing.spacedIds.has(2)).toBe(false);
    expect(clusteredSpacing.spacedIds.has(3)).toBe(true);
  });
});

describe("beatSeconds", () => {
  it("converts tempo to seconds per beat and clamps out-of-range or NaN tempos", () => {
    expect(beatSeconds(120)).toBeCloseTo(0.5);
    expect(beatSeconds(400)).toBeCloseTo(60 / 220);
    expect(beatSeconds(10)).toBeCloseTo(60 / 40);
    expect(beatSeconds(Number.NaN)).toBeCloseTo(0.5);
  });
});
