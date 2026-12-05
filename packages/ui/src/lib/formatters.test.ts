import { describe, expect, it } from "bun:test";
import {
  DEFAULT_FORMAT_PREFS,
  defaultFormatters,
  type FormatPrefs,
  formattersFor,
  isTimeZone,
  runtimeZone,
  zonedParts,
} from "./formatters";

const prefs = (overrides: Partial<FormatPrefs> = {}): FormatPrefs => ({
  ...DEFAULT_FORMAT_PREFS,
  ...overrides,
});

const utc = formattersFor(DEFAULT_FORMAT_PREFS, "UTC");
const AT = "2026-08-03T14:05:09Z";

function expectDateTime(text: string, date: string, time: string) {
  expect(text.startsWith(date)).toBe(true);
  expect(text.endsWith(time)).toBe(true);
  expect(text.length).toBeGreaterThan(date.length + time.length);
}

describe("formatters", () => {
  it("formats dates and times across Date/ISO/ms inputs and handles invalid dates without throwing", () => {
    const ms = Date.parse(AT);
    expect(utc.date(AT)).toBe("3 Aug 2026");
    expect(utc.date(ms)).toBe("3 Aug 2026");
    expect(utc.date(new Date("2026-03-01"))).toBe("1 Mar 2026");
    expectDateTime(utc.dateTime(new Date(ms)), "3 Aug 2026", "14:05");
    expect(utc.time("2026-08-03T00:05:00Z")).toBe("00:05");
    expect(utc.date("not a date")).toBe("Invalid Date");
    expect(utc.dateTime("")).toBe("Invalid Date");
  });

  it("formats full and short relative dates for past, present, and future", () => {
    const now = Date.parse(AT);
    const DAY = 86_400_000;
    const full = (ms: number) => utc.relative(now + ms, now);
    expect(full(-3 * DAY)).toBe("3 days ago");
    expect(full(-DAY)).toBe("yesterday");
    expect(full(-2 * 3_600_000)).toBe("2 hours ago");
    expect(full(-61_000)).toBe("1 minute ago");
    expect(full(-5_000)).toBe("5 seconds ago");
    expect(full(0)).toBe("now");
    expect(full(2 * DAY)).toBe("in 2 days");
    expect(full(-8 * DAY)).toBe("last week");
    expect(full(-40 * DAY)).toBe("last month");
    expect(full(-400 * DAY)).toBe("last year");
    expect(utc.relative("not-a-date", now)).toBe("Invalid Date");
    expect(utc.dayLabel("not-a-date", new Date(now))).toBe("Invalid Date");
    expect(Number.isNaN(zonedParts("not-a-date", "UTC").year)).toBe(true);

    const short = formattersFor(prefs({ relativeWording: "short" }), "UTC");
    const s = (ms: number) => short.relative(now + ms, now);
    expect([
      s(-5_000),
      s(-61_000),
      s(-2 * 3_600_000),
      s(-DAY),
      s(-8 * DAY),
      s(-40 * DAY),
      s(-400 * DAY),
      s(2 * DAY),
    ]).toEqual(["5s", "1m", "2h", "1d", "1w", "1 mth", "1y", "in 2 days"]);
  });

  it("formats duration, timeInSet, timecode, bytes, lufs, and grouped numbers", () => {
    expect(
      [0, 999, 92_000, 3_599_499, 3_600_000, 3_851_000, -5_000].map(
        utc.duration
      )
    ).toEqual(["0:00", "0:01", "1:32", "59:59", "1:00:00", "1:04:11", "0:00"]);
    expect(
      [0, 59, 60, 3_599, 3_600, 8_040, 36_000, -5].map(utc.timeInSet)
    ).toEqual(["<1m", "<1m", "1m", "59m", "1h", "2h 14m", "10h", "<1m"]);
    expect([utc.timecode(92_000), utc.timecode(-1_000)]).toEqual([
      "1:32",
      "0:00",
    ]);
    expect([
      utc.bytes(0),
      utc.bytes(1024),
      utc.bytes(1536),
      utc.bytes(1048576 * 1.256),
      utc.bytes(5 * 1024 ** 3),
      utc.bytes(1600, 1),
      utc.bytes(1600, -1),
      utc.bytes(-5),
      utc.bytes(0.5),
      utc.bytes(Number.NaN),
      utc.bytes(Number.POSITIVE_INFINITY),
      utc.bytes(1024 ** 10),
    ]).toEqual([
      "0 Bytes",
      "1 KB",
      "1.5 KB",
      "1.26 MB",
      "5 GB",
      "1.6 KB",
      "2 KB",
      "0 Bytes",
      "0.5 Bytes",
      "0 Bytes",
      "0 Bytes",
      "1048576 YB",
    ]);
    expect([
      utc.lufs(-14),
      utc.lufs(-8.26),
      utc.lufs(-0.04),
      utc.lufs(1),
    ]).toEqual(["−14.0", "−8.3", "0.0", "1.0"]);
    expect(utc.number(1_234_567)).toBe("1,234,567");
  });

  it("formats tempos (rounding, unit/suffix, non-numeric passthrough) and musical key notations", () => {
    expect(utc.tempo("92.35")).toBe("92.35");
    expect(utc.tempo(127.8, { whole: true, unit: true })).toBe("128 BPM");
    expect(utc.tempo("fast")).toBe("fast");

    const integer = formattersFor(
      prefs({ tempo: { rounding: "integer", suffix: false } }),
      "UTC"
    );
    expect(integer.tempo("92.35")).toBe("92");

    const oneDecimal = formattersFor(
      prefs({ tempo: { rounding: "one-decimal", suffix: true } }),
      "UTC"
    );
    expect(oneDecimal.tempo("92.35")).toBe("92.4 BPM");
    expect(oneDecimal.tempo("128", { unit: false })).toBe("128.0");
    expect(oneDecimal.tempo(109.5, { whole: true, unit: false })).toBe("109.5");

    const keyIn = (keyNotation: FormatPrefs["keyNotation"]) =>
      formattersFor(prefs({ keyNotation }), "UTC").key("C#", "Major");
    expect([
      keyIn("sharps"),
      keyIn("flats"),
      keyIn("camelot"),
      keyIn("openkey"),
    ]).toEqual(["C# Major", "D♭ Major", "3B", "8d"]);
    expect(utc.key(null, null)).toBeNull();
  });

  it("resolves dayLabel in the viewer's time zone and locale", () => {
    const asOf = "2026-08-14T15:00:00Z";
    expect(utc.dayLabel("2026-08-14T08:30:00Z", asOf)).toBe("Today");
    expect(utc.dayLabel("2026-08-13T23:59:00Z", "2026-08-14T00:01:00Z")).toBe(
      "Yesterday"
    );
    expect(utc.dayLabel("2026-08-12T12:00:00Z", asOf)).toBe("Wed 12 Aug");

    const sydney = formattersFor(DEFAULT_FORMAT_PREFS, "Australia/Sydney");
    expect(
      sydney.dayLabel("2026-08-13T22:00:00Z", "2026-08-14T05:00:00Z")
    ).toBe("Today");
    expect(utc.dayLabel("2026-08-13T22:00:00Z", "2026-08-14T05:00:00Z")).toBe(
      "Yesterday"
    );

    const german = formattersFor(prefs({ locale: "de-DE" }), "UTC");
    expect(german.dayLabel("2026-08-14T08:30:00Z", asOf)).toBe("Heute");
    expect(german.dayLabel("2026-08-13T08:30:00Z", asOf)).toBe("Gestern");
  });

  it("keeps bare YYYY-MM-DD dates zone-invariant while shifting full timestamps by time zone", () => {
    const la = formattersFor(DEFAULT_FORMAT_PREFS, "America/Los_Angeles");
    expect(la.date("2026-08-03")).toBe("3 Aug 2026");
    expect(la.calendarDate("2026-08-03")).toBe("Mon 3 Aug");
    expect(la.date("2026-08-03T00:00:00Z")).toBe("2 Aug 2026");
    expectDateTime(la.dateTime("2026-08-03T04:05:00Z"), "2 Aug 2026", "21:05");

    const tokyo = formattersFor(prefs({ timeZone: "Asia/Tokyo" }), "UTC");
    expect(tokyo.time(AT)).toBe("23:05");
    expect(tokyo.monthYear("2019-03-31T20:00:00Z")).toBe("April 2019");

    expect(
      formattersFor(DEFAULT_FORMAT_PREFS, "Etc/GMT-10").calendarDay(
        "2026-06-13T22:30:00Z"
      )
    ).toBe(Date.UTC(2026, 5, 14));
    expect(la.calendarDay("2026-06-13T22:30:00Z")).toBe(Date.UTC(2026, 5, 13));
  });

  it("honours 12h/24h clock preference and locale separators", () => {
    const twelve = formattersFor(prefs({ clock: "12h" }), "UTC");
    expect(twelve.time(AT)).toBe("2:05 pm");
    expect(twelve.time("2026-08-03T00:05:00Z")).toBe("12:05 am");

    const us24 = formattersFor(prefs({ locale: "en-US" }), "UTC");
    expect(us24.time(AT)).toBe("14:05");
    expect(us24.time("2026-08-03T00:05:00Z")).toBe("00:05");

    const german = formattersFor(prefs({ locale: "de-DE" }), "UTC");
    expect(german.date(AT)).toBe("3. Aug. 2026");
    expect(german.number(1_234_567)).toBe("1.234.567");
    expect(german.bytes(1536)).toBe("1,5 KB");
    expect(german.lufs(-14)).toBe("−14,0");
  });

  it("caches defaultFormatters, validates IANA time zones, and extracts zonedParts", () => {
    expect(defaultFormatters("UTC")).toBe(defaultFormatters("UTC"));
    expect(defaultFormatters().timeZone).toBe(runtimeZone());

    expect(isTimeZone("Europe/London")).toBe(true);
    expect(isTimeZone("Mars/Olympus")).toBe(false);
    expect(isTimeZone("")).toBe(false);

    expect(zonedParts(AT, "Asia/Tokyo")).toEqual({
      year: 2026,
      month: 8,
      day: 3,
      hour: 23,
      minute: 5,
      second: 9,
    });
    expect(zonedParts("2026-08-03T00:00:00Z", "UTC").hour).toBe(0);
  });
});
