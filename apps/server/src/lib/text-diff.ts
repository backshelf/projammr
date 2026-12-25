/** How many characters are kept on each side of what changed in a line. */
const CONTEXT = 40;
/** The changed lines a diff prints before it only counts the rest. */
const MAX_LINES = 60;
/** The longest a printed line gets. */
const MAX_LINE_LENGTH = 400;
/** The most line pairs compared; past it the changed region reads as replaced. */
const MAX_PAIRS = 1_000_000;

type Edit = { removed: string[]; added: string[] };

/** The runs of lines that differ, found through the longest common subsequence. */
function editsBetween(a: string[], b: string[]): Edit[] {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) {
    start += 1;
  }
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA -= 1;
    endB -= 1;
  }
  const from = a.slice(start, endA);
  const to = b.slice(start, endB);
  if (from.length === 0 && to.length === 0) return [];
  if (from.length * to.length > MAX_PAIRS) {
    return [{ removed: from, added: to }];
  }

  // common[i][j] is how many lines from[i..] and to[j..] share, in order.
  const common = Array.from(
    { length: from.length + 1 },
    () => new Uint32Array(to.length + 1)
  );
  for (let i = from.length - 1; i >= 0; i -= 1) {
    for (let j = to.length - 1; j >= 0; j -= 1) {
      common[i]![j] =
        from[i] === to[j]
          ? common[i + 1]![j + 1]! + 1
          : Math.max(common[i + 1]![j]!, common[i]![j + 1]!);
    }
  }

  const edits: Edit[] = [];
  let open: Edit | null = null;
  let i = 0;
  let j = 0;
  while (i < from.length || j < to.length) {
    if (i < from.length && j < to.length && from[i] === to[j]) {
      open = null;
      i += 1;
      j += 1;
      continue;
    }
    if (!open) {
      open = { removed: [], added: [] };
      edits.push(open);
    }
    if (
      j >= to.length ||
      (i < from.length && common[i + 1]![j]! >= common[i]![j + 1]!)
    ) {
      open.removed.push(from[i]!);
      i += 1;
    } else {
      open.added.push(to[j]!);
      j += 1;
    }
  }
  return edits;
}

const cut = (line: string) =>
  line.length > MAX_LINE_LENGTH ? `${line.slice(0, MAX_LINE_LENGTH)}…` : line;

/** Both sides of a changed line, cut down to what changed and a little around it. */
function aroundChange(before: string, after: string): [string, string] {
  const shortest = Math.min(before.length, after.length);
  let head = 0;
  while (head < shortest && before[head] === after[head]) head += 1;
  let tail = 0;
  while (
    tail < shortest - head &&
    before[before.length - 1 - tail] === after[after.length - 1 - tail]
  ) {
    tail += 1;
  }
  const start = head > CONTEXT ? head - CONTEXT : 0;
  const clip = (line: string) => {
    const end = tail > CONTEXT ? line.length - tail + CONTEXT : line.length;
    const middle = line.slice(start, end);
    return `${start > 0 ? "…" : ""}${cut(middle)}${end < line.length ? "…" : ""}`;
  };
  return [clip(before), clip(after)];
}

/**
 * What changed between two texts, as `-` and `+` lines with no unchanged lines
 * between them. A long line edited in place shows only the part around the
 * edit. Empty when the texts are equal.
 */
export function textDiff(before: string, after: string): string {
  const lines: string[] = [];
  const split = (text: string) => (text === "" ? [] : text.split("\n"));
  for (const { removed, added } of editsBetween(split(before), split(after))) {
    if (removed.length === added.length) {
      removed.forEach((line, index) => {
        const [was, is] = aroundChange(line, added[index]!);
        lines.push(`- ${was}`, `+ ${is}`);
      });
    } else {
      lines.push(...removed.map((line) => `- ${cut(line)}`));
      lines.push(...added.map((line) => `+ ${cut(line)}`));
    }
  }
  const rest = lines.length - MAX_LINES;
  return rest > 0
    ? [...lines.slice(0, MAX_LINES), `… ${rest} more changed lines`].join("\n")
    : lines.join("\n");
}
