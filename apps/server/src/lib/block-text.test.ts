import { describe, expect, it } from "bun:test";
import { blockLines, noteSummaryText } from "./block-text.js";

const paragraph = (text: string) => ({
  type: "paragraph",
  content: text === "" ? [] : [{ type: "text", text }],
});

describe("blockLines and noteSummaryText", () => {
  it("extracts trimmed lines in document order across nested children, links, empty blocks, and non-arrays", () => {
    expect(
      blockLines([
        {
          ...paragraph("  parent  "),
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
        paragraph("sibling"),
      ])
    ).toEqual(["parent", "see the bridge", "", "sibling"]);

    expect(blockLines(null)).toEqual([]);
    expect(blockLines({ type: "paragraph" })).toEqual([]);
  });

  it("derives title and preview from the first two non-blank lines and caps both at 200 chars", () => {
    expect(
      noteSummaryText([
        paragraph(""),
        {
          type: "heading",
          content: [
            { type: "text", text: "Verse " },
            { type: "link", content: [{ type: "text", text: "one" }] },
          ],
        },
        paragraph(""),
        paragraph("the preview line"),
        paragraph("ignored"),
      ])
    ).toEqual({ title: "Verse one", preview: "the preview line" });

    // A lyric's opening section name is not what it is called.
    expect(
      noteSummaryText([
        { type: "section", content: [{ type: "text", text: "Verse 1" }] },
        paragraph("Halogen in the hallway"),
        paragraph("[Chorus]"),
        paragraph("Burn it down"),
      ])
    ).toEqual({ title: "Halogen in the hallway", preview: "Burn it down" });
    expect(
      noteSummaryText([
        { type: "section", content: [{ type: "text", text: "Verse 1" }] },
      ])
    ).toEqual({ title: "Verse 1", preview: "" });

    expect(noteSummaryText([])).toEqual({ title: "", preview: "" });

    const long = "a".repeat(500);
    const summary = noteSummaryText([paragraph(long), paragraph(long)]);
    expect(summary.title).toHaveLength(200);
    expect(summary.preview).toHaveLength(200);
  });
});
