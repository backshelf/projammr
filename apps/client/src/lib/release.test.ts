import { describe, expect, it } from "bun:test";
import { releasePhrase } from "./release";

describe("releasePhrase", () => {
  it("classifies past, soon (up to 14 days), and future dates with day/week/month buckets", () => {
    const now = new Date(2026, 8, 9);

    expect(releasePhrase("2026-09-08", now)).toEqual({
      label: "Released 1 day ago",
      tone: "past",
    });
    expect(releasePhrase("2026-09-09", now)).toEqual({
      label: "Releases today",
      tone: "soon",
    });
    expect(releasePhrase("2026-09-23", now)).toEqual({
      label: "Releases in 2 weeks",
      tone: "soon",
    });
    expect(releasePhrase("2026-09-24", now)).toEqual({
      label: "Releases in 2 weeks",
      tone: "future",
    });
    expect(releasePhrase("2026-12-08", now)).toEqual({
      label: "Releases in 3 months",
      tone: "future",
    });
  });

  it("counts whole local days across a DST boundary rather than 24-hour spans", () => {
    // Where this date pair straddles a clock change, the local day spans 23 or
    // 25 hours, and a naive ms-diff over 86400000 rounds to the wrong day count.
    const now = new Date(2026, 9, 31);
    expect(releasePhrase("2026-11-01", now)).toEqual({
      label: "Releases tomorrow",
      tone: "soon",
    });
  });
});
