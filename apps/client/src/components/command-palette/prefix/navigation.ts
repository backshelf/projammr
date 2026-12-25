import { searchNoteLines } from "@/lib/notes-client";
import { getMyNotes } from "@/actions/notes";
import { resultHref } from "@/components/command-palette/result-href";
import { clientSearchProject } from "@/components/command-palette/use-search";
import type { ActionContext } from "@/components/commands/types";
import {
  hrefFromParsedRoute,
  noteHref,
  noteMatches,
  noteTitle,
} from "@/lib/utils";
import {
  ArrowRight,
  Disc,
  Filter as FilterIcon,
  Music,
  Notebook as NotebookIcon,
  Sun,
} from "@backshelf/icons";
import { isActionError } from "@workspace/api/lib/action-result";
import { THEMES } from "@workspace/settings/appearance";
import {
  asSearchResult,
  isInProject,
  localRow,
  searchRows,
  type PrefixCommand,
  type PrefixRow,
} from "./types";

async function resolveAny(
  remainder: string,
  ctx: ActionContext,
  signal: AbortSignal
): Promise<PrefixRow[]> {
  if (ctx.projectId === null) return [];
  const data = await clientSearchProject(ctx.projectId, remainder, signal, {
    limit: ctx.resultCap,
  });
  if (isActionError(data)) return [];
  return searchRows(data);
}

/** The signed-in user's notes that hold `query`, each with the line that does. */
async function resolveNotes(
  remainder: string,
  ctx: ActionContext,
  signal: AbortSignal
): Promise<PrefixRow[]> {
  const query = remainder.trim();
  const [notes, lines] = await Promise.all([
    getMyNotes(),
    query.length > 1 ? searchNoteLines(query, signal) : null,
  ]);
  if (isActionError(notes)) return [];

  return notes
    .filter((note) => noteMatches(note, query) || lines?.has(note.id))
    .slice(0, ctx.resultCap)
    .map((note) =>
      localRow(
        String(note.id),
        noteTitle(note.title),
        lines?.get(note.id) || note.preview || undefined
      )
    );
}

function resolveTheme(remainder: string): PrefixRow[] {
  const query = remainder.trim().toLowerCase();
  return THEMES.filter((option) => option.startsWith(query)).map((option) =>
    localRow(option, `${option[0]!.toUpperCase()}${option.slice(1)}`)
  );
}

function resolveNewTrack(remainder: string): PrefixRow[] {
  const title = remainder.trim();
  if (title.length === 0) return [];
  return [localRow(title, `Create track “${title}”`)];
}

function resolveNewSession(remainder: string): PrefixRow[] {
  const name = remainder.trim();
  if (name.length === 0) return [];
  return [localRow(name, `Create session “${name}”`)];
}

function resolveFilter(remainder: string): PrefixRow[] {
  const query = remainder.trim();
  if (query.length === 0) return [];
  return [localRow(query, `Filter this list by “${query}”`)];
}

function pushWithParam(ctx: ActionContext, key: string, value: string) {
  const currentSearch =
    typeof window !== "undefined" ? window.location.search : "";
  const url = new URL(`${ctx.pathname}${currentSearch}`, "http://placeholder");
  url.searchParams.set(key, value);
  ctx.router.push(`${url.pathname}${url.search}`);
}

export const NAVIGATE_PREFIX_COMMANDS: PrefixCommand[] = [
  {
    id: "go",
    prefix: "go ",
    group: "Navigate",
    icon: ArrowRight,
    mode: "async",
    hint: (remainder) => `Go to “${remainder}”…`,
    description: "Jump to a track, collection, session, or asset",
    emptyLabel: (remainder) => `Nothing matching “${remainder}”`,
    isAvailable: isInProject,
    resolve: resolveAny,
    run: (row, ctx) => {
      const result = asSearchResult(row);
      if (result && ctx.projectId !== null) {
        ctx.router.push(resultHref(result, ctx.projectId));
      }
    },
  },
  {
    id: "note",
    prefix: "note ",
    group: "Notebook",
    icon: NotebookIcon,
    mode: "async",
    hint: (remainder) => `Notes matching “${remainder}”…`,
    description: "Jump to a note in your notebook",
    emptyLabel: (remainder) => `No notes matching “${remainder}”`,
    resolve: resolveNotes,
    run: (row, ctx) => {
      if (row.kind === "local") ctx.router.push(noteHref(Number(row.id)));
    },
  },
];

export const THEME_PREFIX_COMMAND: PrefixCommand = {
  id: "theme",
  prefix: "theme ",
  group: "Actions",
  icon: Sun,
  mode: "sync",
  hint: () => "Set the theme…",
  description: "Switch between light, dark, and system theme",
  emptyLabel: (remainder) => `No theme matching “${remainder}”`,
  resolve: (remainder) => resolveTheme(remainder),
  run: (row, ctx) => {
    if (row.kind !== "local") return;
    const theme = THEMES.find((option) => option === row.id);
    if (theme) ctx.setTheme(theme);
  },
};

export const WORKSPACE_PREFIX_COMMANDS: PrefixCommand[] = [
  {
    id: "new-track-titled",
    prefix: "new track ",
    group: "Actions",
    icon: Music,
    mode: "sync",
    hint: () => "Create a track with this title…",
    description: "Create a new track, prefilled with the typed title",
    emptyLabel: () => "Type a title",
    isAvailable: (ctx) => ctx.canEdit && isInProject(ctx),
    resolve: (remainder) => resolveNewTrack(remainder),
    run: (row, ctx) => {
      if (row.kind !== "local" || ctx.projectId === null) return;
      const href = hrefFromParsedRoute({ kind: "track-new" }, ctx.projectId);
      ctx.router.push(`${href}?title=${encodeURIComponent(row.id)}`);
    },
  },
  {
    id: "new-session-named",
    prefix: "new session ",
    group: "Actions",
    icon: Disc,
    mode: "sync",
    hint: () => "Create a session with this name…",
    description: "Create a new session, prefilled with the typed name",
    emptyLabel: () => "Type a name",
    isAvailable: (ctx) => ctx.canEdit && isInProject(ctx),
    resolve: (remainder) => resolveNewSession(remainder),
    run: (row, ctx) => {
      if (row.kind !== "local" || ctx.projectId === null) return;
      const href = hrefFromParsedRoute({ kind: "session-new" }, ctx.projectId);
      ctx.router.push(`${href}?name=${encodeURIComponent(row.id)}`);
    },
  },
  {
    id: "filter",
    prefix: "filter ",
    group: "Actions",
    icon: FilterIcon,
    mode: "sync",
    hint: () => "Filter the current list…",
    description: "Filter the table on this page by a search term",
    emptyLabel: () => "Type a search term",
    // Every table a query filters is a project's list, on a project's page.
    isAvailable: (ctx) => isInProject(ctx) && ctx.route.kind !== "not-found",
    resolve: (remainder) => resolveFilter(remainder),
    run: (row, ctx) => {
      if (row.kind === "local") pushWithParam(ctx, "q", row.id);
    },
  },
];
