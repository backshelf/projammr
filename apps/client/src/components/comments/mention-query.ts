import type { Mentionable } from "@/components/comments/comment-backend";

/** The longest an `@` reaches for a name before it is only an at sign. */
const MAX_QUERY = 40;

/** What is being typed after an `@`, up to the caret, and where the `@` is. */
export type MentionQuery = { at: number; text: string };

/**
 * The name being typed at the caret: the text since the last `@` on this line,
 * when that `@` starts a word. Null while no name is being typed.
 */
export function mentionQueryAt(
  content: string,
  caret: number
): MentionQuery | null {
  const before = content.slice(0, caret);
  const at = before.lastIndexOf("@");
  if (at === -1 || before.length - at > MAX_QUERY) return null;
  if (at > 0 && /[\p{L}\p{N}_]/u.test(before[at - 1]!)) return null;
  const text = before.slice(at + 1);
  return /[\n\r]/.test(text) || text.startsWith(" ") ? null : { at, text };
}

/** The people whose name, or any word of it, starts with what was typed. */
export function matchMentions(
  people: readonly Mentionable[],
  text: string
): Mentionable[] {
  const typed = text.toLowerCase();
  return people.filter(({ name }) => {
    const lower = name.toLowerCase();
    // A finished name is only offered again while it could still be a longer one.
    if (lower === typed.trimEnd()) return typed === lower;
    return (
      lower.startsWith(typed) ||
      lower.split(/\s+/).some((word) => word.startsWith(typed))
    );
  });
}

/** The text with the name in place of what was typed, and where the caret goes. */
export function insertMention(
  content: string,
  query: MentionQuery,
  name: string
): { content: string; caret: number } {
  const rest = content.slice(query.at + 1 + query.text.length);
  const inserted = `@${name}${/^\s/.test(rest) ? "" : " "}`;
  return {
    content: content.slice(0, query.at) + inserted + rest,
    caret: query.at + inserted.length + (/^\s/.test(rest) ? 1 : 0),
  };
}
