import { describe, expect, it } from "bun:test";
import { releasePhrase } from "./release";

describe("releasePhrase", () => {
  it("classifies past, soon (up to 14 days), and future dates with day/week/month buckets", () => {
    const now = new Date("2026-09-09T12:00:00Z");

    expect(releasePhrase("2026-09-08", "UTC", now)).toEqual({
      label: "Released 1 day ago",
      tone: "past",
    });
    expect(releasePhrase("2026-09-09", "UTC", now)).toEqual({
      label: "Releases today",
      tone: "soon",
    });
    expect(releasePhrase("2026-09-23", "UTC", now)).toEqual({
      label: "Releases in 2 weeks",
      tone: "soon",
    });
    expect(releasePhrase("2026-09-24", "UTC", now)).toEqual({
      label: "Releases in 2 weeks",
      tone: "future",
    });
    expect(releasePhrase("2026-12-08", "UTC", now)).toEqual({
      label: "Releases in 3 months",
      tone: "future",
    });
  });

  it("counts whole local days across a DST boundary rather than 24-hour spans", () => {
    // Where this date pair straddles a clock change, the local day spans 23 or
    // 25 hours, and a naive ms-diff over 86400000 rounds to the wrong day count.
    const now = new Date("2026-10-31T12:00:00Z");
    expect(releasePhrase("2026-11-01", "America/New_York", now)).toEqual({
      label: "Releases tomorrow",
      tone: "soon",
    });
  });

  it("uses the viewer timeZone rather than server-local or UTC time across date boundaries", () => {
    // 2026-09-10T02:00:00Z is still 2026-09-09 in America/Los_Angeles (UTC-7)
    // and already 2026-09-10 in Asia/Tokyo (UTC+9).
    const instant = new Date("2026-09-10T02:00:00Z");

    expect(releasePhrase("2026-09-10", "America/Los_Angeles", instant)).toEqual(
      {
        label: "Releases tomorrow",
        tone: "soon",
      }
    );
    expect(releasePhrase("2026-09-10", "Asia/Tokyo", instant)).toEqual({
      label: "Releases today",
      tone: "soon",
    });
  });
});
