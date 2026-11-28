import type { HeatmapDay } from "@workspace/api/api";
import { describe, expect, it } from "bun:test";
import { heatmapCells, heatmapDays, levelFor, streaks } from "./heatmap";

const day = (day: string, saves: number): HeatmapDay => ({
  day,
  saves,
  sessions: 0,
});

describe("heatmap", () => {
  it("maps save counts onto intensity levels 0..4", () => {
    expect([0, 1, 2, 3, 4, 6, 7].map(levelFor)).toEqual([0, 1, 2, 2, 3, 3, 4]);
  });

  it("heatmapDays lists exact [from, to) days without padding", () => {
    const start = new Date(Date.UTC(2026, 0, 1));
    expect(heatmapDays([], start, start)).toEqual([]);
    expect(
      heatmapDays([day("2026-01-02", 4)], start, new Date(Date.UTC(2026, 0, 4)))
    ).toEqual([
      { day: "2026-01-01", level: 0, saves: 0 },
      { day: "2026-01-02", level: 3, saves: 4 },
      { day: "2026-01-03", level: 0, saves: 0 },
    ]);
  });

  it("heatmapCells pads by weekStart, stays invariant over a full year, and steps cleanly across DST", () => {
    const thu = new Date(Date.UTC(2026, 0, 1));
    const fri = new Date(Date.UTC(2026, 0, 2));
    const padCount = (weekStart: number) =>
      heatmapCells([], thu, fri, weekStart).filter((c) => c.day == null).length;
    expect([padCount(0), padCount(1), padCount(6)]).toEqual([4, 3, 5]);

    const mon = new Date(Date.UTC(2026, 10, 2));
    expect(
      heatmapCells([], mon, new Date(Date.UTC(2026, 10, 9)), 1)[0]
    ).toEqual({ day: "2026-11-02", level: 0, saves: 0 });

    const yearFrom = new Date(Date.UTC(2025, 8, 21));
    const yearTo = new Date(Date.UTC(2026, 8, 27));
    const dated = (ws: number) =>
      heatmapCells([], yearFrom, yearTo, ws).filter((c) => c.day != null);
    expect(dated(1)).toEqual(dated(0));
    expect(dated(0)).toHaveLength(53 * 7);

    // US DST ended 2026-11-01; UTC stepping must neither drop nor duplicate a day.
    const dstWeek = heatmapCells(
      [],
      new Date(Date.UTC(2026, 10, 1)),
      new Date(Date.UTC(2026, 10, 8))
    );
    expect(dstWeek.map((c) => c.day)).toEqual([
      "2026-11-01",
      "2026-11-02",
      "2026-11-03",
      "2026-11-04",
      "2026-11-05",
      "2026-11-06",
      "2026-11-07",
    ]);
  });

  it("streaks computes longest, current (today/yesterday/broken), and days since", () => {
    expect(streaks([], new Date("2026-01-01"))).toEqual({
      longest: 0,
      since: null,
      current: 0,
    });

    expect(
      streaks(
        [
          day("2026-01-01", 1),
          day("2026-01-02", 1),
          day("2026-01-04", 1),
          day("2026-01-05", 1),
          day("2026-01-06", 1),
        ],
        new Date("2026-01-06")
      )
    ).toEqual({ longest: 3, since: 0, current: 3 });

    expect(
      streaks(
        [day("2026-01-06", 1), day("2026-01-07", 1)],
        new Date("2026-01-08")
      )
    ).toEqual({ longest: 2, since: 1, current: 2 });

    expect(streaks([day("2026-01-05", 2)], new Date("2026-01-08"))).toEqual({
      longest: 1,
      since: 3,
      current: 0,
    });
  });
});
