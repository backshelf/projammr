import type { TableEntityKind } from "@workspace/api/api";
import { pluralizeCount } from "@workspace/session-diff/format";

/** What the deleting page knows is on the row; a table knows none of it. */
type KnownLoss = { versions?: number; attachments?: number };

const counted = (count: number | undefined, noun: string) =>
  count === undefined
    ? `${noun}s`
    : count > 0
      ? pluralizeCount(count, noun)
      : null;

/**
 * What deleting `count` rows of a kind takes with it and what it leaves, which
 * is the body of every confirm that asks. A kind that can be put away instead
 * says so.
 */
export const DELETION_LOSS: Record<
  TableEntityKind,
  (count: number, known?: KnownLoss) => string
> = {
  track: (count, known) => {
    const lost = [
      counted(known?.versions, "audio version"),
      counted(known?.attachments, "attachment"),
    ].filter((part) => part !== null);
    return [
      `This also deletes ${count === 1 ? "its" : "their"} ${[...lost, "comments", "lyrics", "notes"].join(", ")} and share links.`,
      "Sessions stay in the project.",
      "It cannot be undone.",
      `To keep ${count === 1 ? "the track" : "the tracks"} but clear ${count === 1 ? "it" : "them"} from your lists, archive ${count === 1 ? "it" : "them"} instead.`,
    ].join(" ");
  },
  collection: (count) =>
    count === 1
      ? "Its tracks stay in the project. Its artwork, notes, comments, attachments and share links are deleted. This cannot be undone. To keep the collection but clear it from your lists, archive it instead."
      : "Their tracks stay in the project. Their artwork, notes, comments, attachments and share links are deleted. This cannot be undone. To keep the collections but clear them from your lists, archive them instead.",
  session: (count) =>
    count === 1
      ? "Its save history, notes, comments and attachments are deleted. Its track stays, and so does the set on your computer. This cannot be undone."
      : "Their save history, notes, comments and attachments are deleted. Their tracks stay, and so do the sets on your computer. This cannot be undone.",
};
