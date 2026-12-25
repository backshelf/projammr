import { describe, expect, it } from "bun:test";
import { blockLines, readBlockLines } from "./block-text";

const block = (type: string, text: string, children?: unknown[]) => ({
  type,
  content: text ? [{ type: "text", text }] : [],
  ...(children ? { children } : {}),
});

describe("block text", () => {
  it("reads every block in order, through links and nesting, and nothing from a non-document", () => {
    expect(
      blockLines([
        {
          ...block("paragraph", "  parent  "),
          children: [
            {
              type: "heading",
              content: [
                { type: "text", text: "see " },
                {
                  type: "link",
                  content: [{ type: "text", text: "the bridge" }],
                },
              ],
            },
          ],
        },
        { type: "divider" },
      ])
    ).toEqual(["parent", "see the bridge", ""]);
    expect(blockLines(null)).toEqual([]);
  });

  it("marks section blocks and bracketed lines as section names", () => {
    expect(
      readBlockLines([
        block("section", "Verse 1"),
        block("paragraph", "[Chorus]"),
        block("paragraph", "a line [quietly]"),
      ]).map((line) => line.section)
    ).toEqual([true, true, false]);
  });
});
