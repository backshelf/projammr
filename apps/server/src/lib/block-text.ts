import { readBlockLines } from "@workspace/media/block-text";

export {
  blockLines,
  inlineText,
  type Block,
} from "@workspace/media/block-text";

const SUMMARY_LIMIT = 200;

/**
 * A note's first two written lines: the first becomes its title, the second its
 * list preview. Blank blocks are skipped, so a document that opens with an
 * empty paragraph is still titled by the first thing typed into it, and so are
 * section names, which would title every lyric "Verse 1". A document of
 * nothing but section names is titled by them. An empty document has an empty
 * title, which is what the client renders as "New note".
 */
export function noteSummaryText(doc: unknown): {
  title: string;
  preview: string;
} {
  const written = readBlockLines(doc).filter((line) => line.text);
  const words = written.filter((line) => !line.section);
  const [title, preview] = words.length > 0 ? words : written;
  return {
    title: title?.text.slice(0, SUMMARY_LIMIT) ?? "",
    preview: preview?.text.slice(0, SUMMARY_LIMIT) ?? "",
  };
}
