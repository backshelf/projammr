import { describe, expect, it } from "bun:test";
import { heatmapCells, streaks } from "@workspace/ui/lib/heatmap";
import { trailingWeekRange } from "./heatmap-range";

const dayKey = (date: Date) => date.toISOString().slice(0, 10);

describe("trailingWeekRange", () => {
  it.each([
    {
      zone: "Australia/Sydney (east of UTC)",
      tz: "Australia/Sydney",
      // 08:00 local on the 25th is still the 24th in UTC.
      asOf: Date.UTC(2026, 8, 24, 22, 0),
      today: "2026-09-25",
      save: Date.UTC(2026, 8, 24, 22, 0),
      windowStart: Date.UTC(2026, 8, 25 - 7, 14, 0),
      windowEnd: Date.UTC(2026, 8, 25, 14, 0),
    },
    {
      zone: "America/Los_Angeles (west of UTC)",
      tz: "America/Los_Angeles",
      // 21:00 local on the 24th is already the 25th in UTC.
      asOf: Date.UTC(2026, 8, 25, 4, 0),
      today: "2026-09-24",
      save: Date.UTC(2026, 8, 25, 3, 0),
      windowStart: Date.UTC(2026, 8, 24 - 6, 7, 0),
      windowEnd: Date.UTC(2026, 8, 25, 7, 0),
    },
  ])(
    "aligns grid days and query bounds to local midnight in $zone",
    ({ tz, asOf, today, save, windowStart, windowEnd }) => {
      const range = trailingWeekRange(1, new Date(asOf), tz);

      expect(dayKey(range.today)).toBe(today);
      expect(range.query).toEqual({ from: windowStart, to: windowEnd, tz });
      expect(save).toBeGreaterThanOrEqual(range.query.from);
      expect(save).toBeLessThan(range.query.to);

      const days = [{ day: today, saves: 1, sessions: 1 }];
      const cells = heatmapCells(days, range.from, range.to);
      expect(cells[cells.length - 1]).toMatchObject({ day: today, saves: 1 });
      expect(streaks(days, range.today).since).toBe(0);
    }
  );

  it("cuts the window on local midnights across a daylight-saving change", () => {
    // Los Angeles falls back on 2026-11-01: the window is 14 days of which
    // one is 25 hours long.
    const { from, to, query } = trailingWeekRange(
      2,
      new Date(Date.UTC(2026, 10, 10, 20, 0)),
      "America/Los_Angeles"
    );

    expect(dayKey(from)).toBe("2026-10-28");
    expect(dayKey(to)).toBe("2026-11-11");
    expect(query.from).toBe(Date.UTC(2026, 9, 28, 7, 0));
    expect(query.to).toBe(Date.UTC(2026, 10, 11, 8, 0));
  });
});
