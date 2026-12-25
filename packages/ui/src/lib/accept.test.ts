import { describe, expect, it } from "bun:test";
import { acceptedFormats, matchesAccept, refusedFilesMessage } from "./accept";

const AUDIO = ".wav,.aiff,.aif,audio/*";

describe("matchesAccept", () => {
  it("matches by extension, by MIME type and by a MIME wildcard", () => {
    expect(matchesAccept({ name: "Mix.WAV", type: "" }, AUDIO)).toBe(true);
    expect(matchesAccept({ name: "memo.m4a", type: "audio/mp4" }, AUDIO)).toBe(
      true
    );
    expect(
      matchesAccept({ name: "notes.txt", type: "text/plain" }, AUDIO)
    ).toBe(false);
    expect(
      matchesAccept({ name: "a.png", type: "image/png" }, "image/png")
    ).toBe(true);
  });
});

describe("refusedFilesMessage", () => {
  it("names the file and the formats taken", () => {
    expect(acceptedFormats(AUDIO)).toBe("WAV, AIFF");
    expect(refusedFilesMessage([{ name: "notes.txt" }], AUDIO)).toBe(
      "Couldn't add notes.txt. This takes WAV, AIFF."
    );
  });
});
