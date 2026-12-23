import { describe, expect, it } from "bun:test";
import {
  isBlankDocument,
  isBlankStoredDocument,
  parseInitialValue,
} from "./block-document";

const blocks = [
  { type: "paragraph", content: [{ type: "text", text: "a line" }] },
];
const emptyDocument = [{ type: "paragraph" }];

describe("block-document", () => {
  it("parseInitialValue decodes block arrays, single-encoded JSON arrays, and falls back to an empty paragraph for invalid or empty inputs", () => {
    expect<unknown>(parseInitialValue(blocks)).toEqual(blocks);
    expect<unknown>(parseInitialValue(JSON.stringify(blocks))).toEqual(blocks);
    expect<unknown>(
      parseInitialValue(JSON.stringify(JSON.stringify(blocks)))
    ).toEqual(emptyDocument);
    expect<unknown>(parseInitialValue("just some words")).toEqual(
      emptyDocument
    );
    expect<unknown>(
      parseInitialValue(JSON.stringify("just some words"))
    ).toEqual(emptyDocument);
    expect<unknown>(parseInitialValue("42")).toEqual(emptyDocument);
    expect<unknown>(parseInitialValue("true")).toEqual(emptyDocument);
    expect<unknown>(parseInitialValue("null")).toEqual(emptyDocument);
    expect<unknown>(parseInitialValue("")).toEqual(emptyDocument);
    expect<unknown>(parseInitialValue(null)).toEqual(emptyDocument);
    expect<unknown>(parseInitialValue(undefined)).toEqual(emptyDocument);
    expect<unknown>(
      parseInitialValue(JSON.stringify({ notes: "a line" }))
    ).toEqual(emptyDocument);
    expect<unknown>(parseInitialValue({ notes: "a line" })).toEqual(
      emptyDocument
    );
  });

  it("isBlankDocument and isBlankStoredDocument detect blank vs populated content", () => {
    expect(isBlankDocument([{ type: "paragraph" }])).toBe(true);
    expect(isBlankDocument([{ type: "paragraph", content: [] }])).toBe(true);
    expect(isBlankDocument(blocks)).toBe(false);
    expect(
      isBlankDocument([{ type: "bulletListItem", children: blocks }])
    ).toBe(false);

    expect(isBlankStoredDocument(null)).toBe(true);
    expect(isBlankStoredDocument(undefined)).toBe(true);
    expect(isBlankStoredDocument("")).toBe(true);
    expect(isBlankStoredDocument(emptyDocument)).toBe(true);
    expect(isBlankStoredDocument(JSON.stringify(emptyDocument))).toBe(true);
    expect(isBlankStoredDocument(blocks)).toBe(false);
    expect(isBlankStoredDocument(JSON.stringify(blocks))).toBe(false);
    expect(isBlankStoredDocument("not json")).toBe(true);
    expect(isBlankStoredDocument(JSON.stringify(JSON.stringify(blocks)))).toBe(
      true
    );

    // Empty stored arrays fall back to a non-empty paragraph block; string and
    // whitespace-only text nodes are classified accurately.
    expect<unknown>(parseInitialValue("[]")).toEqual(emptyDocument);
    expect<unknown>(parseInitialValue([])).toEqual(emptyDocument);
    expect(isBlankDocument([{ type: "paragraph", content: "hello" }])).toBe(
      false
    );
    expect(isBlankDocument([{ type: "paragraph", content: "   " }])).toBe(true);
    expect(
      isBlankDocument([
        { type: "paragraph", content: [{ type: "text", text: "" }] },
      ])
    ).toBe(true);
    expect(
      isBlankDocument([
        { type: "paragraph", content: [{ type: "text", text: "   " }] },
      ])
    ).toBe(true);
  });
});
