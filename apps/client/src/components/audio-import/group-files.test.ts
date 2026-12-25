import { describe, expect, it } from "bun:test";
import { draftTracks, titleFromFilename } from "./group-files";

const file = (name: string, lastModified = 0) =>
  new File(["x"], name, { lastModified });

const drafts = (names: string[], together: boolean) =>
  draftTracks(
    names.map((name) => file(name)),
    { together }
  ).map(({ title, files }) => [title, files.map((f) => f.name)]);

describe("draftTracks", () => {
  it("makes a track per file, titled from its name", () => {
    expect(drafts(["Song v1.wav", "Song v2.wav"], false)).toEqual([
      ["Song v1", ["Song v1.wav"]],
      ["Song v2", ["Song v2.wav"]],
    ]);
  });

  it("puts a song's numbered tries in one track, in number order", () => {
    expect(
      drafts(
        [
          "Coast Road v10.wav",
          "coast_road_v2.wav",
          "Other.mp3",
          "Coast Road.wav",
          "Coast Road (mix 3).wav",
        ],
        true
      )
    ).toEqual([
      [
        "Coast Road",
        [
          "Coast Road.wav",
          "coast_road_v2.wav",
          "Coast Road (mix 3).wav",
          "Coast Road v10.wav",
        ],
      ],
      ["Other", ["Other.mp3"]],
    ]);
  });

  it("does not take a track number for a try, or drop one from a song with one file", () => {
    expect(
      drafts(["Track 01.wav", "Track 02.wav", "Alone v3.wav"], true)
    ).toEqual([
      ["Track 01", ["Track 01.wav"]],
      ["Track 02", ["Track 02.wav"]],
      ["Alone v3", ["Alone v3.wav"]],
    ]);
  });
});

describe("titleFromFilename", () => {
  it("drops the extension alone, and names a file that has nothing else", () => {
    expect(titleFromFilename("St. Ives 1.2.wav")).toBe("St. Ives 1.2");
    expect(titleFromFilename(".wav")).toBe("Untitled track");
  });
});
