import type { PartialBlock } from "@blocknote/core";

/**
 * Parse a stored value (a block array or single-encoded JSON array string) into
 * PartialBlock[] for initialContent. Falls back to an empty paragraph block for
 * invalid or empty inputs.
 */
export function parseInitialValue(raw?: unknown): PartialBlock[] {
  let value: unknown = raw;

  if (typeof value === "string") {
    if (!value) return [{ type: "paragraph" }];
    try {
      value = JSON.parse(value);
    } catch {
      return [{ type: "paragraph" }];
    }
  }

  if (!value || !Array.isArray(value) || value.length === 0) {
    return [{ type: "paragraph" }];
  }

  return value as PartialBlock[];
}

function hasVisibleContent(content: unknown): boolean {
  if (typeof content === "string") {
    return content.trim().length > 0;
  }
  if (!Array.isArray(content)) {
    return false;
  }
  return content.some((item) => {
    if (typeof item === "string") {
      return item.trim().length > 0;
    }
    if (!item || typeof item !== "object") {
      return false;
    }
    const record = item as { text?: unknown; content?: unknown };
    if (typeof record.text === "string") {
      return record.text.trim().length > 0;
    }
    if ("content" in record) {
      return hasVisibleContent(record.content);
    }
    return true;
  });
}

/**
 * Whether a document has nothing written in it — the empty paragraph an
 * editor opens with, and nothing else. Such a document never creates a note.
 */
export const isBlankDocument = (blocks: readonly object[]): boolean =>
  blocks.every((block) => {
    const { content, children } = block as {
      content?: unknown;
      children?: unknown;
    };
    const hasChildren =
      Array.isArray(children) &&
      children.length > 0 &&
      !isBlankDocument(children as readonly object[]);
    return !hasChildren && !hasVisibleContent(content);
  });

/**
 * Whether a stored rich-text value (a block array, its JSON, or nothing) would
 * open as a blank editor.
 */
export const isBlankStoredDocument = (raw: unknown): boolean =>
  isBlankDocument(parseInitialValue(raw));
