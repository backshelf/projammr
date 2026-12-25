import { describe, expect, it } from "bun:test";
import { csvFile } from "./csv.js";

const lines = (text: string) => text.slice(1).split("\r\n").slice(0, -1);

describe("csvFile", () => {
  it("quotes a field that would otherwise split", () => {
    expect(
      lines(csvFile(["Title", "Artists"], [['Say "hi"', "Ada, Bo"]]))
    ).toEqual(["Title,Artists", '"Say ""hi""","Ada, Bo"']);
  });

  it("writes nothing for an absent value, and Yes or No for a flag", () => {
    expect(lines(csvFile(["a", "b", "c"], [[null, true, false]]))).toEqual([
      "a,b,c",
      ",Yes,No",
    ]);
  });

  it("keeps typed text from running as a formula, and numbers as numbers", () => {
    expect(
      lines(
        csvFile(
          ["Title", "LUFS"],
          [
            ["=HYPERLINK(1)", "-14.2"],
            ["-ish", -9],
          ]
        )
      )
    ).toEqual(["Title,LUFS", "'=HYPERLINK(1),-14.2", "'-ish,-9"]);
  });

  it("starts with a byte order mark, so Excel reads accents", () => {
    expect(csvFile(["Título"], []).startsWith("\uFEFFTítulo")).toBe(true);
  });
});
