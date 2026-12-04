import { describe, expect, it } from "bun:test";
import {
  areaPath,
  curvePath,
  curvePathFromX,
  envelopePath,
  fillToLevelPath,
  VIEW_HEIGHT,
  VIEW_WIDTH,
  xOf,
  yOf,
} from "./spectrum-geometry";

const WINDOW: [number, number] = [-66, -18];
const HZ = [20, 200, 2000, 20000];
const DB = [-60, -30, -40, -50];

describe("spectrum-geometry", () => {
  it("maps frequencies logarithmically across 20 Hz..20 kHz and clamps dB to the window", () => {
    expect(xOf(20)).toBe(0);
    expect(xOf(1000)).toBeCloseTo(566.3, 1);
    expect(xOf(20000)).toBeCloseTo(VIEW_WIDTH, 6);

    expect(yOf(-18, WINDOW)).toBe(0);
    expect(yOf(-66, WINDOW)).toBe(VIEW_HEIGHT);
    expect(yOf(0, WINDOW)).toBe(0);
    expect(yOf(-120, WINDOW)).toBe(VIEW_HEIGHT);
  });

  it("draws curvePath segments and returns empty string for no bands", () => {
    const d = curvePath(HZ, DB, WINDOW);
    expect(d.startsWith("M")).toBe(true);
    expect(d.match(/L/g)).toHaveLength(HZ.length - 1);
    expect(curvePath([], [], WINDOW)).toBe("");
    expect(
      curvePathFromX(
        HZ.map((hz) => xOf(hz).toFixed(1)),
        DB,
        WINDOW
      )
    ).toBe(d);
  });

  it("closes areaPath to the floor at both ends and returns empty for no bands", () => {
    const d = areaPath(HZ, DB, WINDOW);
    expect(d.startsWith(curvePath(HZ, DB, WINDOW))).toBe(true);
    expect(d).toEndWith(
      `L${xOf(20000).toFixed(1)} ${VIEW_HEIGHT}L${xOf(20).toFixed(1)} ${VIEW_HEIGHT}Z`
    );
    expect(areaPath([], [], WINDOW)).toBe("");
  });

  it("closes envelopePath around min and max bands and returns empty for no bands", () => {
    const min = [-70, -40, -50, -60];
    const d = envelopePath(HZ, min, DB, WINDOW);
    expect(d.match(/L/g)).toHaveLength(HZ.length * 2 - 1);
    expect(d).toEndWith("Z");
    expect(d).toContain(`${xOf(20).toFixed(1)} ${yOf(-70, WINDOW).toFixed(1)}`);
    expect(envelopePath([], [], [], WINDOW)).toBe("");
  });

  it("closes fillToLevelPath along the reference level line", () => {
    const d = fillToLevelPath([20, 20000], [6, 6], [-12, 12], 0);
    expect(d.endsWith("L1000.0 50.0L0.0 50.0Z")).toBe(true);
  });
});
