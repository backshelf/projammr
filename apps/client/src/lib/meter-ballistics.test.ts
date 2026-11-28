import { describe, expect, it } from "bun:test";

import {
  follow,
  holdPeak,
  meterFraction,
  meterStep,
  roomEnergy,
} from "./meter-ballistics";

const BALLISTICS = { attackMs: 10, releaseMs: 300 };

describe("meter-ballistics", () => {
  it("rises faster than it falls, converges, and jumps directly under reduced motion", () => {
    const risen = follow(0, 1, 16, BALLISTICS);
    const fallen = 1 - follow(1, 0, 16, BALLISTICS);
    expect(risen).toBeGreaterThan(fallen);
    expect(follow(0.3, 1, 0, BALLISTICS)).toBe(0.3);
    expect(follow(0, 1, 5000, BALLISTICS)).toBeCloseTo(1, 5);
    expect(meterStep(0, 1, 16, BALLISTICS, true)).toBe(1);
    expect(meterStep(0.7, 0, 16, BALLISTICS, true)).toBe(0);
  });

  it("holds peaks during holdMs then falls without dropping below the live reading", () => {
    const options = { holdMs: 1000, fallPerSecond: 10 };
    expect(holdPeak({ value: -10, heldMs: 900 }, -5, 16, options)).toEqual({
      value: -5,
      heldMs: 0,
    });
    expect(holdPeak({ value: -5, heldMs: 0 }, -20, 500, options).value).toBe(
      -5
    );
    expect(
      holdPeak({ value: -5, heldMs: 1000 }, -20, 100, options).value
    ).toBeCloseTo(-6, 5);
    expect(
      holdPeak({ value: -5, heldMs: 5000 }, -5.5, 1000, options).value
    ).toBe(-5.5);
  });

  it("maps LUFS ruler to 0..1 with clamping and lifts roomEnergy on loud transients", () => {
    expect(meterFraction(-14)).toBe(0.5);
    expect(meterFraction(-40)).toBe(0);
    expect(meterFraction(3)).toBe(1);
    expect(meterFraction(-Infinity)).toBe(0);

    expect(roomEnergy(-Infinity, -Infinity)).toBe(0);
    expect(roomEnergy(-4, -9)).toBeGreaterThan(0.85);
    expect(roomEnergy(-12, -18)).toBeGreaterThan(roomEnergy(-18, -18));
  });
});
