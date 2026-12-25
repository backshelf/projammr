import { describe, expect, it } from "bun:test";
import type { ShareOption, Sharelink } from "@workspace/api/api";
import {
  defaultAudio,
  expiryLabel,
  fromDateInputValue,
  hasExpired,
  NEVER_EXPIRES,
  neverExpires,
  shareActionError,
  shareErrorKind,
  shareFacts,
  toDateInputValue,
} from "./share-links";
import { defaultFormatters } from "@workspace/ui/lib/formatters";

const format = defaultFormatters("UTC");

describe("share link expiry", () => {
  it("treats the far-future sentinel and rounded variants as never expiring", () => {
    expect(neverExpires(NEVER_EXPIRES)).toBe(true);
    expect(neverExpires("9998-01-01T00:00:00.000Z")).toBe(true);
    expect(hasExpired(NEVER_EXPIRES)).toBe(false);
    expect(expiryLabel(NEVER_EXPIRES, format)).toBe("Never expires");
  });

  it("distinguishes lapsed vs live links and keeps a picked expiry date live through the entire day", () => {
    const now = Date.UTC(2026, 8, 12);
    expect(hasExpired("2026-09-01T00:00:00.000Z", now)).toBe(true);
    expect(hasExpired("2026-10-01T00:00:00.000Z", now)).toBe(false);
    expect(expiryLabel("2026-09-01T00:00:00.000Z", format, now)).toMatch(
      /^Expired 1 Sept? 2026$/
    );
    expect(expiryLabel("2026-10-01T00:00:00.000Z", format, now)).toBe(
      "Expires 1 Oct 2026"
    );

    const stored = fromDateInputValue("2026-11-03");
    expect(toDateInputValue(stored)).toBe("2026-11-03");
    expect(hasExpired(stored, new Date(2026, 10, 3, 12).getTime())).toBe(false);
    expect(hasExpired(stored, new Date(2026, 10, 4, 0, 1).getTime())).toBe(
      true
    );
  });

  it("guards fromDateInputValue and toDateInputValue against empty or invalid dates without throwing", () => {
    expect(() => fromDateInputValue("")).not.toThrow();
    expect(fromDateInputValue("")).toBe("");
    expect(fromDateInputValue("not-a-date")).toBe("");
    expect(fromDateInputValue("2026-02-31")).toBe("");
    expect(fromDateInputValue("2026-13-01")).toBe("");
    expect(toDateInputValue("not-a-date")).toBe("");
  });
});

describe("defaultAudio", () => {
  const track = (
    audios: { id: number; version: number; isPrimary: boolean }[]
  ) =>
    ({
      id: 1,
      title: "T",
      position: null,
      audios: audios.map((audio) => ({ ...audio, fileName: null })),
    }) as ShareOption;

  it("prefers the primary version over a newer non-primary version, falling back to newest", () => {
    expect(
      defaultAudio(
        track([
          { id: 20, version: 2, isPrimary: false },
          { id: 10, version: 1, isPrimary: true },
        ])
      )?.id
    ).toBe(10);
    expect(
      defaultAudio(
        track([
          { id: 20, version: 2, isPrimary: false },
          { id: 10, version: 1, isPrimary: false },
        ])
      )?.id
    ).toBe(20);
  });
});

describe("shareErrorKind and shareActionError", () => {
  it("classifies 404/410 share errors distinctly and leaves 429/5xx to the caller", () => {
    expect(shareErrorKind({ error: "x", status: 404 })).toBe("invalid");
    expect(shareErrorKind({ error: "x", status: 410 })).toBe("expired");
    expect(shareErrorKind({ error: "x", status: 410, code: "revoked" })).toBe(
      "revoked"
    );
    expect(shareErrorKind({ error: "x", status: 429 })).toBeNull();
    expect(shareErrorKind({ error: "x", status: 500 })).toBeNull();

    expect(
      shareActionError({ error: "Gone", status: 410, code: "revoked" })
    ).toEqual({
      error: "This share link was turned off",
      status: 410,
      code: "revoked",
    });
    const passthrough = { error: "Too many requests", status: 429 };
    expect(shareActionError(passthrough)).toBe(passthrough);
  });
});

describe("shareFacts", () => {
  const audio = (durationMs?: number | null, version?: number) => ({
    id: 1,
    ...(durationMs !== undefined ? { durationMs } : {}),
    ...(version !== undefined ? { version } : {}),
  });
  const share = (
    entityType: Sharelink["entityType"],
    tracks: Array<Sharelink["tracks"][number]["trackAudio"]>
  ) =>
    ({
      entityType,
      tracks: tracks.map((trackAudio, i) => ({
        id: i,
        trackAudio,
        artwork: null,
      })),
    }) as Sharelink;

  it("counts only tracks with audio and formats collection totals across sub-minute, minute, and hour ranges", () => {
    expect(shareFacts(share("collection", [audio(90_000), {}]), format)).toBe(
      "Shared collection · 1 track · 1 min"
    );
    expect(shareFacts(share("collection", [audio(30_000)]), format)).toBe(
      "Shared collection · 1 track · <1 min"
    );
    expect(shareFacts(share("collection", [audio(3_840_000)]), format)).toBe(
      "Shared collection · 1 track · 1 h 4 min"
    );
  });

  it("formats a track's timecode and version while omitting absent fields", () => {
    expect(shareFacts(share("track", [audio(222_000, 3)]), format)).toBe(
      "Shared track · 3:42 · version 3"
    );
    expect(shareFacts(share("track", [audio(null)]), format)).toBe(
      "Shared track"
    );
  });
});
