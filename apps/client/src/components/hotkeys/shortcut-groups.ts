import type { ListedCommand } from "@/components/commands/types";
import { GLOBAL_SCOPE } from "@workspace/ui/lib/keymap";

/**
 * Commands grouped under their headings in first-seen order, the global
 * scope's commands first and then each scope a surface pushes.
 */
export function groupByHeading<T extends { group: string; scope?: string }>(
  commands: readonly T[]
): [string, T[]][] {
  const global = (command: T) =>
    (command.scope ?? GLOBAL_SCOPE) === GLOBAL_SCOPE;
  const groups = new Map<string, T[]>();
  for (const command of [
    ...commands.filter(global),
    ...commands.filter((command) => !global(command)),
  ]) {
    const rows = groups.get(command.group) ?? [];
    rows.push(command);
    groups.set(command.group, rows);
  }
  return [...groups];
}

/** One line of the shortcuts list. */
export type ShortcutLine = {
  id: string;
  label: string;
  /** The keys to press; two combos read as the range from one to the other. */
  combos: readonly string[];
  available: boolean;
};

/** The groups whose keys act on one kind of page or surface, not everywhere. */
const PAGE_GROUPS: ReadonlySet<string> = new Set([
  "Track",
  "Table",
  "Board",
  "Notebook",
]);

const SEEK_TENTH = /^seek-to-(\d)$/;

/** A group's lines, with the ten seek-to-tenth digits as one while they keep their default keys. */
function shortcutLines(commands: readonly ListedCommand[]): ShortcutLine[] {
  const tenths = commands.filter(
    ({ id, keys }) => SEEK_TENTH.exec(id)?.[1] === keys[0]
  );
  const merged = tenths.length === 10;
  const lines: ShortcutLine[] = [];
  for (const command of commands) {
    if (merged && tenths.includes(command)) {
      if (command !== tenths[0]) continue;
      lines.push({
        id: "seek-to-tenth",
        label: "Seek to 0–90%",
        combos: ["0", "9"],
        available: command.available,
      });
      continue;
    }
    lines.push({
      id: command.id,
      label: command.label,
      combos: command.keys.slice(0, 1),
      available: command.available,
    });
  }
  return lines;
}

/**
 * The commands with keys as the shortcuts list shows them: the groups that act
 * on the page in front of the reader first, then the ones that work anywhere,
 * then those of other pages. `query` keeps the lines whose label or group
 * holds every word of it.
 */
export function shortcutGroups(
  commands: readonly ListedCommand[],
  query = ""
): [string, ShortcutLine[]][] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const rank = (group: string, lines: readonly ShortcutLine[]) => {
    if (!PAGE_GROUPS.has(group)) return 1;
    return lines.some(({ available }) => available) ? 0 : 2;
  };
  return groupByHeading(commands.filter((command) => command.keys.length > 0))
    .map(([group, rows]) => ({ group, lines: shortcutLines(rows) }))
    .map((entry) => ({ ...entry, rank: rank(entry.group, entry.lines) }))
    .sort((a, b) => a.rank - b.rank)
    .map(({ group, lines }): [string, ShortcutLine[]] => [
      group,
      lines.filter(({ label }) => {
        const text = `${group} ${label}`.toLowerCase();
        return words.every((word) => text.includes(word));
      }),
    ])
    .filter(([, lines]) => lines.length > 0);
}
