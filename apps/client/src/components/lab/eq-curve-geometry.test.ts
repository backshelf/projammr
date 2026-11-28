import { describe, expect, test } from "bun:test";
import {
  bandFraction,
  dragToBand,
  EQ_GAIN_WINDOW,
  gainAtFraction,
  hzAtFraction,
  nearestBand,
  qDragStep,
  Q_MAX,
  Q_MIN,
  stepGain,
  stepHz,
  stepQFromDrag,
  stepQFromWheel,
} from "./eq-curve-geometry";

describe("eq-curve-geometry", () => {
  test("maps fractions logarithmically across 20 Hz..20 kHz, linearly across gain, and clamps out-of-range", () => {
    expect(hzAtFraction(0)).toBe(20);
    expect(hzAtFraction(0.5)).toBeCloseTo(Math.sqrt(20 * 20000), 5);
    expect(hzAtFraction(1)).toBe(20000);
    expect(hzAtFraction(-1)).toBe(20);
    expect(hzAtFraction(2)).toBe(20000);

    expect(gainAtFraction(0)).toBe(EQ_GAIN_WINDOW[1]);
    expect(gainAtFraction(1)).toBe(EQ_GAIN_WINDOW[0]);
    expect(gainAtFraction(-1)).toBe(EQ_GAIN_WINDOW[1]);
    expect(gainAtFraction(2)).toBe(EQ_GAIN_WINDOW[0]);
  });

  test("round-trips band position through bandFraction and dragToBand", () => {
    const band = { hz: 1000, gainDb: 6 };
    const pos = bandFraction(band);
    const back = dragToBand(pos.x, pos.y);
    expect(back.hz).toBeCloseTo(band.hz, 0);
    expect(back.gainDb).toBeCloseTo(band.gainDb, 5);
  });

  test("nearestBand finds hit handle, picks closest of two nearby, and returns null when far", () => {
    const bands = [
      { hz: 100, gainDb: 0 },
      { hz: 1000, gainDb: 6 },
      { hz: 10000, gainDb: -6 },
    ];
    const pos = bandFraction(bands[1]!);
    expect(nearestBand(bands, pos.x, pos.y)).toBe(1);
    expect(nearestBand(bands, 0.5, 0.5)).toBeNull();

    const close = [
      { hz: 950, gainDb: 0 },
      { hz: 1050, gainDb: 0 },
    ];
    const a = bandFraction(close[0]!);
    const b = bandFraction(close[1]!);
    expect(nearestBand(close, (a.x + b.x) / 2 - 0.002, (a.y + b.y) / 2)).toBe(
      0
    );
  });

  test("stepGain and stepHz apply coarse/fine increments, proportional frequency steps, and clamping", () => {
    expect(stepGain(0, 1, false)).toBe(1);
    expect(stepGain(0, -1, false)).toBe(-1);
    expect(stepGain(0, 1, true)).toBeCloseTo(0.1, 5);
    expect(stepGain(EQ_GAIN_WINDOW[1], 1, false)).toBe(EQ_GAIN_WINDOW[1]);
    expect(stepGain(EQ_GAIN_WINDOW[0], -1, false)).toBe(EQ_GAIN_WINDOW[0]);

    const up = stepHz(1000, 1, false);
    expect(up).toBeGreaterThan(1000);
    expect(stepHz(10000, 1, false) - 10000).toBeGreaterThan(up - 1000);
    expect(stepHz(1000, 1, true) - 1000).toBeLessThan(up - 1000);
    expect(stepHz(20, -1, false)).toBe(20);
    expect(stepHz(20000, 1, false)).toBe(20000);
  });

  test("stepQFromDrag and stepQFromWheel move Q in the right direction, scale with fine, and clamp", () => {
    expect(stepQFromDrag(1, -0.1)).toBeGreaterThan(1);
    expect(stepQFromDrag(1, 0.1)).toBeLessThan(1);
    expect(stepQFromDrag(Q_MAX, -1)).toBe(Q_MAX);
    expect(stepQFromDrag(Q_MIN, 1)).toBe(Q_MIN);

    expect(stepQFromWheel(1, -100, false)).toBeGreaterThan(1);
    expect(stepQFromWheel(1, 100, false)).toBeLessThan(1);
    const coarse = stepQFromWheel(1, -100, false) - 1;
    const fine = stepQFromWheel(1, -100, true) - 1;
    expect(fine).toBeGreaterThan(0);
    expect(fine).toBeLessThan(coarse);
    expect(stepQFromWheel(Q_MAX, -5000, false)).toBe(Q_MAX);
    expect(stepQFromWheel(Q_MIN, 5000, false)).toBe(Q_MIN);
  });

  test("qDragStep anchors on the first move so repeated jitter does not compound Q", () => {
    const first = qDragStep(null, 0.7, 0.5);
    expect(first).toEqual({ origin: { q: 0.7, y: 0.5 }, q: 0.7 });

    const second = qDragStep(first.origin, 999, 0.4);
    const third = qDragStep(second.origin, 999, 0.3);
    expect(third.origin).toEqual(first.origin);
    expect(third.q).toBe(stepQFromDrag(0.7, 0.3 - 0.5));
    expect(qDragStep(third.origin, 999, 0.5).q).toBe(0.7);

    let { origin, q } = first;
    for (let i = 0; i < 5; i++) {
      ({ origin, q } = qDragStep(origin, q, 0.4));
    }
    expect(q).toBeCloseTo(stepQFromDrag(0.7, -0.1), 10);
  });

  test("qDragStep re-anchors from the current Q after releasing and re-holding shift", () => {
    const held = qDragStep(null, 0.7, 0.5);
    const moved = qDragStep(held.origin, 0.7, 0.4);
    const reheld = qDragStep(null, moved.q, 0.4);

    expect(reheld.q).toBe(moved.q);
    expect(reheld.origin).toEqual({ q: moved.q, y: 0.4 });
  });
});
