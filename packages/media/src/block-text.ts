/**
 * The plain text of a stored block document. The server reads a note's title,
 * preview and text export from it, and the client copies and exports the text
 * an editor holds, so both agree on what "the text of a block" means.
 */

type Inline =
  { type: "text"; text: string } | { type: "link"; content: unknown };

/** The fields of a stored block read here; the editor owns the rest. */
export type Block = {
  id?: string;
  type?: string;
  props?: Record<string, unknown>;
  content?: unknown;
  children?: Block[];
};

/** A block's inline content as one string, reading through links. */
export const inlineText = (content: unknown): string =>
  Array.isArray(content)
    ? (content as Inline[])
        .map((run) =>
          run.type === "text"
            ? run.text
            : run.type === "link"
              ? inlineText(run.content)
              : ""
        )
        .join("")
    : "";

/** One block's own text and whether it names a section ("Verse 1"). */
export type BlockLine = { text: string; section: boolean };

/** Lyrics typed or pasted without the editor's rule still mark a section so. */
const SECTION_MARKER = /^\[[^\]]+\]$/;

/** Every block's line in document order, parent before children. */
export function readBlockLines(doc: unknown): BlockLine[] {
  const out: BlockLine[] = [];
  const walk = (blocks: Block[]) => {
    for (const block of blocks) {
      const text = inlineText(block.content).trim();
      out.push({
        text,
        section: block.type === "section" || SECTION_MARKER.test(text),
      });
      if (block.children?.length) walk(block.children);
    }
  };
  if (Array.isArray(doc)) walk(doc as Block[]);
  return out;
}

/**
 * Every block's text in document order. Blocks with no inline content — a
 * divider, a table — contribute an empty line rather than disappearing, so a
 * caller that wants only the written lines filters them out and one that
 * renders the document keeps its shape.
 */
export const blockLines = (doc: unknown): string[] =>
  readBlockLines(doc).map((line) => line.text);
