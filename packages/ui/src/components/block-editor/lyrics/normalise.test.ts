import type { PartialBlock } from "@blocknote/core";
import { describe, expect, it } from "bun:test";
import { splitSoftBreaks } from "./normalise";

const text = (text: string, styles: Record<string, unknown> = {}) =>
  ({ type: "text", text, styles }) as const;

const paragraph = (
  content: Extract<PartialBlock["content"], unknown[]>,
  id = "block-1"
): PartialBlock => ({ id, type: "paragraph", content });

describe("splitSoftBreaks", () => {
  it("splits soft-broken paragraphs into per-line blocks while preserving inline styles across runs", () => {
    expect(
      splitSoftBreaks([paragraph([text("a\nb", { bold: true })])])
    ).toEqual([
      {
        id: "block-1",
        type: "paragraph",
        content: [text("a", { bold: true })],
      },
      {
        id: undefined,
        type: "paragraph",
        content: [text("b", { bold: true })],
      },
    ]);

    expect(
      splitSoftBreaks([paragraph([text("a\n"), text("b", { italic: true })])])
    ).toEqual([
      { id: "block-1", type: "paragraph", content: [text("a")] },
      {
        id: undefined,
        type: "paragraph",
        content: [text("b", { italic: true })],
      },
    ]);
  });

  it("leaves paragraphs without soft breaks or containing non-text inline nodes untouched", () => {
    const plain = [paragraph([text("one line")])];
    expect(splitSoftBreaks(plain)[0]).toBe(plain[0]);

    const linked = [
      paragraph([
        { type: "link", href: "https://example.com", content: [text("a\nb")] },
      ]),
    ];
    expect(splitSoftBreaks(linked)[0]).toBe(linked[0]);
  });
});
