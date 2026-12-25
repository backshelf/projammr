/** A range filter's ends, each `null` where the range is left open. */
export type Range<T> = { from: T | null; to: T | null };

const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;

/** A number written as a JSON number or as its decimal text. */
export function parseNumber(raw: unknown): number | undefined {
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : undefined;
  if (typeof raw !== "string" || !NUMBER.test(raw.trim())) return undefined;
  const n = Number(raw.trim());
  return Number.isFinite(n) ? n : undefined;
}

/** A calendar day written `YYYY-MM-DD` that exists. */
export function parseDate(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const day = raw.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!match) return undefined;
  const [year, month, date] = match.slice(1).map(Number) as [
    number,
    number,
    number,
  ];
  const parsed = new Date(Date.UTC(year, month - 1, date));
  return parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === date
    ? day
    : undefined;
}

/**
 * `<from>..<to>` with either end left empty for an open range. Both ends empty,
 * no `..`, or an end that does not parse is no filter at all. `from` above
 * `to` is a real, empty range.
 */
export function parseRange<T>(
  raw: string,
  parse: (end: string) => T | undefined
): Range<T> | undefined {
  const split = raw.indexOf("..");
  if (split < 0) return undefined;
  const ends = [raw.slice(0, split).trim(), raw.slice(split + 2).trim()];
  if (ends.every((end) => end === "")) return undefined;
  const [from, to] = ends.map((end) => (end === "" ? null : parse(end)));
  if (from === undefined || to === undefined) return undefined;
  return { from, to };
}
