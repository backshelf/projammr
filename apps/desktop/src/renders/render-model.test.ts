import { describe, expect, test } from "bun:test";

import {
  extensionOf,
  factsOf,
  fileName,
  folderOf,
  isDecidable,
  mainFileIndex,
  namesOf,
  percentOf,
  reasonsOf,
  uploadsLine,
  visibleCards,
} from "./render-model";
import { card, pair } from "./test-cards";

const format = {
  timecode: (ms: number) =>
    `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`,
  bytes: (size: number) => `${Math.round(size / 1_048_576)} MB`,
  timeInSet: (seconds: number) => {
    const minutes = Math.round(seconds / 60);
    return minutes < 60
      ? `${minutes}m`
      : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
  },
};

describe("render-model", () => {
  test("parses POSIX/Windows paths and formats single, pair, distinct-stem, and multi-format names", () => {
    expect(fileName("/Users/producer/Exports/v4.wav")).toBe("v4.wav");
    expect(fileName("C:\\Exports\\v4.wav")).toBe("v4.wav");
    expect(folderOf("/Users/producer/Exports/v4.wav")).toBe(
      "/Users/producer/Exports"
    );
    expect(folderOf("v4.wav")).toBe("");
    expect(extensionOf("v4.wav")).toBe(".wav");
    expect(extensionOf("README")).toBe("");

    expect(namesOf(card())).toBe("science123 v4.wav");
    expect(namesOf(pair())).toBe("science123 v4.wav and .mp3");
    expect(
      namesOf(
        pair({
          files: [
            { path: "/x/Mix.wav", size: 10 },
            { path: "/x/Mix master.mp3", size: 5 },
          ],
        })
      )
    ).toBe("Mix.wav and Mix master.mp3");
    expect(
      namesOf(
        pair({
          files: [
            { path: "/x/Mix.wav", size: 10 },
            { path: "/x/Mix.mp3", size: 5 },
            { path: "/x/Mix.flac", size: 7 },
          ],
        })
      )
    ).toBe("Mix.wav, .mp3 and .flac");
  });

  test("picks uploaded or largest file and formats uploadsLine across states", () => {
    expect(mainFileIndex(pair({ uploadedFile: 1 }))).toBe(1);
    expect(
      mainFileIndex(
        pair({
          uploadedFile: null,
          files: [
            { path: "/x/Mix.mp3", size: 5 },
            { path: "/x/Mix.wav", size: 10 },
          ],
        })
      )
    ).toBe(1);

    expect(uploadsLine(pair(), format.bytes)).toBe("uploads the .wav (48 MB)");
    expect(uploadsLine(pair({ state: "added" }), format.bytes)).toBe(
      "uploaded the .wav (48 MB)"
    );
    expect(uploadsLine(card(), format.bytes)).toBeNull();
    expect(uploadsLine(pair({ state: "over-limit" }), format.bytes)).toBeNull();
    expect(uploadsLine(pair({ uploadedFile: null }), format.bytes)).toBeNull();
  });

  test("formats factsOf (bounce timing, pair upload, fallback duration, batch) and non-timing reasonsOf", () => {
    expect(factsOf(card(), format)).toEqual([
      "3:42",
      "bounced 4 min after your last save",
      "48 MB",
    ]);
    expect(factsOf(card({ bouncedAfterMs: -4 * 60_000 }), format)[1]).toBe(
      "bounced 4 min before your last save"
    );
    expect(factsOf(card({ bouncedAfterMs: 20_000 }), format)[1]).toBe(
      "bounced less than a minute after your last save"
    );
    expect(factsOf(card({ bouncedAfterMs: 134 * 60_000 }), format)[1]).toBe(
      "bounced 2h 14m after your last save"
    );
    expect(factsOf(pair({ bouncedAfterMs: null }), format)).toEqual([
      "3:42",
      "uploads the .wav (48 MB)",
    ]);
    expect(
      factsOf(card({ bouncedAfterMs: null, durationMs: null }), format, 90)
    ).toEqual(["1:30", "48 MB"]);
    expect(factsOf(card({ batch: 3 }), format)).toContain("3 files");

    expect(reasonsOf(card())).toEqual(["named like the set", "in its folder"]);
    expect(
      reasonsOf(
        card({
          bouncedAfterMs: null,
          reasonKinds: { named: false, inFolder: false, nearSave: true },
        })
      )
    ).toEqual([]);
  });

  test("clamps percentOf and filters visibleCards and isDecidable states", () => {
    expect(percentOf({ sent: 12, total: 48 })).toBe(25);
    expect(percentOf({ sent: 60, total: 48 })).toBe(100);
    expect(percentOf({ sent: 5, total: 0 })).toBe(0);
    expect(percentOf(null)).toBe(0);

    expect(
      visibleCards([card({ id: 1, state: "waiting" }), card({ id: 2 })]).map(
        (c) => c.id
      )
    ).toEqual([2]);
    expect(isDecidable(card())).toBe(true);
    expect(isDecidable(card({ state: "over-limit" }))).toBe(true);
    for (const state of ["uploading", "queued-offline", "added"] as const) {
      expect(isDecidable(card({ state }))).toBe(false);
    }
  });
});
