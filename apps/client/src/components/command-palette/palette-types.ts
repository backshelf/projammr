import type { ListedCommand } from "@/components/commands/types";

export const SEARCH_LIMIT = 50;

/** A command that shows in the palette: the `hidden` ones a query still finds. */
export type PaletteCommand = ListedCommand & {
  palette: NonNullable<ListedCommand["palette"]>;
};

export function isPaletteCommand(
  command: ListedCommand
): command is PaletteCommand {
  return command.palette !== undefined;
}

/** Palette commands grouped by their `group` field, in first-seen order. */
export function actionGroups<T extends { group: string }>(
  items: readonly T[]
): [string, T[]][] {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const existing = groups.get(item.group);
    if (existing) existing.push(item);
    else groups.set(item.group, [item]);
  }
  return [...groups.entries()];
}

export type PlayTarget =
  | { kind: "track"; id: number; title: string }
  | { kind: "collection"; id: number; title: string };
