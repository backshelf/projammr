import { describe, expect, it } from "bun:test";
import { textDiff } from "./text-diff.js";

describe("textDiff", () => {
  it("says nothing for equal texts, and prints only the lines that changed", () => {
    expect(textDiff("a\nb", "a\nb")).toBe("");
    expect(textDiff("a\nb\nc\nd\ne", "a\nB\nc\ne\nf")).toBe(
      "- b\n+ B\n- d\n+ f"
    );
    expect(textDiff("", "one\ntwo")).toBe("+ one\n+ two");
    expect(textDiff("one", "")).toBe("- one");
  });

  it("cuts a long line edited in place down to the edit", () => {
    const head = "x".repeat(500);
    const tail = "y".repeat(500);
    expect(textDiff(`${head}cat${tail}`, `${head}cut${tail}`)).toBe(
      [
        `- …${"x".repeat(39)}cat${"y".repeat(39)}…`,
        `+ …${"x".repeat(39)}cut${"y".repeat(39)}…`,
      ].join("\n")
    );
  });

  it("counts what is past the line limit", () => {
    const many = Array.from({ length: 100 }, (_, i) => `line ${i}`).join("\n");
    const lines = textDiff("", many).split("\n");
    expect(lines).toHaveLength(61);
    expect(lines.at(-1)).toBe("… 40 more changed lines");
  });

  it("answers for texts too long to align line by line", () => {
    const text = (word: string) =>
      Array.from({ length: 1100 }, (_, i) => `${word} ${i}`).join("\n");
    expect(textDiff(text("a"), text("b"))).toStartWith("- a 0\n+ b 0");
  });
});
