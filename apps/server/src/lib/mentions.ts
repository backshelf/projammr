/** Whether a character can be part of a word, so `me@host` names nobody. */
const WORD = /[\p{L}\p{N}_]/u;

/**
 * The people `text` names with `@`: "@Olive Owner, too loud" names Olive Owner.
 * Names are matched whole and without regard to case, the longest one first, so
 * "@Olive Owner" does not also name an Olive. Two people with the same name are
 * both named, since the text cannot tell them apart.
 */
export function mentionedIn<T extends { name: string }>(
  text: string,
  people: readonly T[]
): T[] {
  const named = people
    .map((person) => ({ person, key: person.name.trim().toLowerCase() }))
    .filter(({ key }) => key !== "")
    .sort((a, b) => b.key.length - a.key.length);
  const lower = text.toLowerCase();
  const found = new Set<T>();

  for (
    let at = lower.indexOf("@");
    at !== -1;
    at = lower.indexOf("@", at + 1)
  ) {
    if (at > 0 && WORD.test(lower[at - 1]!)) continue;
    const rest = lower.slice(at + 1);
    const match = named.find(
      ({ key }) =>
        rest.startsWith(key) &&
        (rest.length === key.length || !WORD.test(rest[key.length]!))
    );
    if (!match) continue;
    for (const { person, key } of named) {
      if (key === match.key) found.add(person);
    }
  }

  return [...found];
}
