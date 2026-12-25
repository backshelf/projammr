/** `m:ss`, `h:mm:ss` or bare seconds as whole seconds, or null for anything else. */
export function parseTimecode(text: string): number | null {
  const parts = text.trim().split(":");
  if (parts.length > 3 || !parts.every((part) => /^\d+$/.test(part))) {
    return null;
  }
  const [first = 0, ...rest] = parts.map(Number);
  if (rest.some((part) => part > 59)) return null;
  return rest.reduce((total, part) => total * 60 + part, first);
}
