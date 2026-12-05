import type { SearchResult } from "@/components/command-palette/use-search";
import type { ActionContext } from "@/components/commands/types";
import type { PalettePrefixCommand } from "@workspace/settings/groups/palette";
import type { ComponentType } from "react";

/**
 * A row a prefix command offers to select. `search` wraps a `SearchResult`
 * from a round trip; `local` is a synchronously computed option — a parsed
 * value, a confirmation, a name from a small fixed or already-loaded list —
 * with nothing to search for.
 */
export type PrefixRow =
  | { kind: "search"; result: SearchResult }
  | { kind: "local"; id: string; title: string; subtitle?: string };

/**
 * A command that consumes the rest of the query as an argument — `play low
 * tide` looks up "low tide" and offers the matching tracks to play, rather
 * than matching a fixed label the way a `CommandAction` does.
 *
 * `resolve` and `run` are split so the round trip (or synchronous lookup) and
 * the thing done with a chosen row stay independent: several commands can
 * resolve the same way and differ only in what they do with the row.
 *
 * `mode: "async"` commands resolve over a debounced, abortable round trip
 * (typically a search request) — `resolve` returns a promise and is only
 * called once the remainder stops changing for a beat. `mode: "sync"`
 * commands compute their rows directly from the remainder on every keystroke
 * — `theme dark` doesn't need a network round trip to know what it means.
 */
export type PrefixCommand = {
  id: PalettePrefixCommand;
  prefix: string;
  group: string;
  icon: ComponentType<{ className?: string }>;
  /** Shown while `resolve` is in flight, and as the heading for its rows. */
  hint: (remainder: string) => string;
  /**
   * What the command does, for the "Commands" group shown when the query
   * doesn't (yet) match a complete prefix — discovery copy, independent of
   * `hint`'s in-progress wording, e.g. "Change this track's status".
   */
  description: string;
  emptyLabel: (remainder: string) => string;
  isAvailable?: (ctx: ActionContext) => boolean;
} & (
  | {
      mode: "async";
      resolve: (
        remainder: string,
        ctx: ActionContext,
        signal: AbortSignal
      ) => Promise<PrefixRow[]>;
    }
  | {
      mode: "sync";
      resolve: (remainder: string, ctx: ActionContext) => PrefixRow[];
    }
) & {
    run: (row: PrefixRow, ctx: ActionContext) => void | Promise<void>;
  };

export const isInProject = (ctx: ActionContext) => ctx.projectId !== null;

export function searchRows(results: SearchResult[]): PrefixRow[] {
  return results.map((result) => ({ kind: "search", result }));
}

/** Unwraps a `PrefixRow` back into the `SearchResult` a search-backed command expects. */
export function asSearchResult(row: PrefixRow): SearchResult | null {
  return row.kind === "search" ? row.result : null;
}

/**
 * `id` doubles as the value handed to `run` — the row it comes from just
 * confirms a parse, so `run` re-derives the value from `row.id` rather than
 * closing over a variable from `resolve`.
 */
export function localRow(
  id: string,
  title: string,
  subtitle?: string
): PrefixRow {
  return { kind: "local", id, title, subtitle };
}
