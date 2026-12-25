/** How much of a comment a feed row quotes before it is cut short. */
const EXCERPT_LENGTH = 160;

export function excerpt(content: string): string {
  const text = content.trim();
  return text.length > EXCERPT_LENGTH
    ? `${text.slice(0, EXCERPT_LENGTH).trimEnd()}…`
    : text;
}
