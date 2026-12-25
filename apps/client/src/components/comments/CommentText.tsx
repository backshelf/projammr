import type { CommentWithUser } from "@workspace/api/api";
import { Fragment } from "react";

const escapeRegExp = (text: string) =>
  text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A comment's words, with the members it names in ink. */
export function CommentText({
  content,
  mentions,
}: Pick<CommentWithUser, "content"> &
  Partial<Pick<CommentWithUser, "mentions">>) {
  if (!mentions?.length) return content;
  const names = [...new Set(mentions.map((person) => person.name.trim()))]
    .sort((a, b) => b.length - a.length)
    .map(escapeRegExp);
  // Splitting on one group puts the names at the odd places.
  return content
    .split(new RegExp(`(@(?:${names.join("|")}))`, "giu"))
    .map((part, index) =>
      index % 2 === 1 ? (
        // eslint-disable-next-line @eslint-react/no-array-index-key -- the parts of one text, in its order
        <span key={index} className="text-ink">
          {part}
        </span>
      ) : (
        // eslint-disable-next-line @eslint-react/no-array-index-key -- the parts of one text, in its order
        <Fragment key={index}>{part}</Fragment>
      )
    );
}
