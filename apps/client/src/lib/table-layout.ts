import { serializeVisibility, TABLE_PARAM } from "@/lib/table-params";
import type { TableEntityKind } from "@workspace/api/api";
import type { SettingsValues } from "@workspace/settings";

/** `tables.lastLayouts`'s value: each project's tables, as they were left. */
export type LastLayouts = SettingsValues["tables.lastLayouts"];

/**
 * A table that remembers its layout: a kind's own list, a collection page's
 * track list, or the project home's collections.
 */
export type TablePlace = keyof LastLayouts[string];

/** The place of a kind's table inside an entity page; none for one that has no such table. */
export const EMBEDDED_PLACE: Record<TableEntityKind, TablePlace | undefined> = {
  track: "collectionTracks",
  collection: "projectCollections",
  session: undefined,
};

/** What a layout is made of: how rows are arranged, never which rows show. */
const LAYOUT_PARAMS = [
  TABLE_PARAM.sort,
  TABLE_PARAM.visibility,
  TABLE_PARAM.order,
  TABLE_PARAM.sizing,
  TABLE_PARAM.grouping,
] as const;

/** `query` narrowed to its layout params. */
export function layoutQueryOf(query: string): string {
  const incoming = new URLSearchParams(query);
  const out = new URLSearchParams();
  for (const key of LAYOUT_PARAMS) {
    const value = incoming.get(key);
    if (value) out.set(key, value);
  }
  return out.toString();
}

/** The layout a table was left in; `undefined` when nothing is remembered. */
export function lastLayoutOf(
  layouts: LastLayouts,
  projectId: number,
  place: TablePlace
): { layout: string; sort?: string; view?: "list" | "board" } | undefined {
  const query = layouts[String(projectId)]?.[place];
  if (query === undefined) return undefined;
  const params = new URLSearchParams(query);
  const view = params.get(TABLE_PARAM.view);
  return {
    layout: layoutQueryOf(query),
    sort: params.get(TABLE_PARAM.sort) ?? undefined,
    view: view === "list" || view === "board" ? view : undefined,
  };
}

/**
 * `layouts` with a table's layout, or whether it is a list or a board,
 * replaced; whichever `patch` leaves out keeps what was remembered.
 */
export function rememberLayout(
  layouts: LastLayouts,
  projectId: number,
  place: TablePlace,
  patch: { layout?: string; view?: "list" | "board" }
): LastLayouts {
  const last = lastLayoutOf(layouts, projectId, place);
  const params = new URLSearchParams(patch.layout ?? last?.layout ?? "");
  const view = patch.view ?? last?.view;
  if (view) params.set(TABLE_PARAM.view, view);
  const key = String(projectId);
  return {
    ...layouts,
    [key]: { ...layouts[key], [place]: params.toString() },
  };
}

/** `layouts` without `place`, in one project or, with none given, in all of them. */
export function forgetLayout(
  layouts: LastLayouts,
  place: TablePlace,
  projectId?: number
): LastLayouts {
  const next: LastLayouts = {};
  for (const [key, places] of Object.entries(layouts)) {
    if (projectId !== undefined && key !== String(projectId)) {
      next[key] = places;
      continue;
    }
    const rest = { ...places };
    delete rest[place];
    if (Object.keys(rest).length > 0) next[key] = rest;
  }
  return next;
}

/** The layout a kind's list has by the viewer's settings, before they change it there. */
export function defaultLayoutQuery(
  kind: TableEntityKind,
  values: Pick<
    SettingsValues,
    `tables.${TableEntityKind}${"Columns" | "Sort" | "Grouping"}`
  >
): string {
  const params = new URLSearchParams();
  const visibility = serializeVisibility(values[`tables.${kind}Columns`]);
  if (visibility) params.set(TABLE_PARAM.visibility, visibility);
  const sort = values[`tables.${kind}Sort`];
  if (sort) params.set(TABLE_PARAM.sort, sort);
  const grouping = values[`tables.${kind}Grouping`];
  if (grouping) params.set(TABLE_PARAM.grouping, grouping);
  return params.toString();
}

const LAYOUT_SETTING =
  /^tables\.(track|collection|session)(Columns|Sort|Grouping|View)$/;

/**
 * A member's own settings write, with the remembered layouts it overrules
 * dropped: a list left sorted by title must not hide the default sort they
 * just chose for it.
 */
export function dropOverruledLayouts<P extends Record<string, unknown>>(
  patch: P,
  layouts: LastLayouts
): P | (P & { "tables.lastLayouts": LastLayouts }) {
  let next = layouts;
  for (const key of Object.keys(patch)) {
    const kind = LAYOUT_SETTING.exec(key)?.[1] as TableEntityKind | undefined;
    if (kind) next = forgetLayout(next, kind);
  }
  return JSON.stringify(next) === JSON.stringify(layouts)
    ? patch
    : { ...patch, "tables.lastLayouts": next };
}
