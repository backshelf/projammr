import type { ApiClient } from "@workspace/api/lib/authed-client";
import { collectionApi } from "@/entities/collection/api";
import { projectApi } from "@/entities/project/api";
import { sessionApi } from "@/entities/session/api";
import { trackApi } from "@/entities/track/api";
import type { PageResult } from "@/components/tables/generic-table-types";
import type {
  ActionError,
  ApiBulkSelection,
  CollectionBulkPatch,
  CollectionPatch,
  CollectionsPageQuery,
  CreatedCollection,
  CreatedSession,
  CreatedTrack,
  EntityKind,
  Label,
  ListCollection,
  ListSession,
  ListTrack,
  MoveReport,
  NewCollection,
  NewSession,
  NewTrack,
  ProjectPatch,
  SessionBulkPatch,
  SessionPatch,
  SessionsPageQuery,
  TableEntityKind,
  TrackBulkPatch,
  TrackPatch,
  TracksPageQuery,
} from "@workspace/api/api";

/** What a move would drop, asked of the server before the move is made. */
export type MovePreview = Pick<MoveReport, "droppedFields">;

/**
 * A bulk selection: either an explicit list of row ids, or every row matching
 * the current server-side filter (the flag the table sends once the user picks
 * "select all N" past a single page — the client can't enumerate ids it was
 * never sent). The `all` form carries the active filter params so the server
 * rebuilds the same `where` clause the list query used.
 */
export type BulkSelection =
  { ids: number[]; all?: undefined } | Extract<ApiBulkSelection, { all: true }>;

/** What a bulk patch answers: how many rows it wrote, and the patches that put
 *  them back as they were, each with the values it expects to replace. */
export type BulkPatched = {
  updated: number;
  undo: {
    ids: number[];
    patch: Record<string, unknown>;
    expected: Record<string, unknown>;
  }[];
};

/** Labels to add and take off by id; `names` adds labels made on the spot. */
export type BulkLabelChange = {
  add: number[];
  remove: number[];
  names?: string[];
};

export type BulkLabelled = {
  updated: number;
  undo: { ids: number[]; add: number[]; remove: number[] }[];
};

/**
 * The row ids a selection names outright, or `undefined` when it stands for
 * every row matching the filter and only the server can enumerate it.
 */
export function selectedIdsOf(selection: BulkSelection): number[] | undefined {
  return selection.all ? undefined : selection.ids;
}

/**
 * The params a table's scope pins, as an `all` selection carries them: the
 * kind's page query for an empty view is exactly what the scope fixes (the
 * archived tracks page's `archived: "only"`, a collection's `collection`),
 * which the URL's filter params never hold. Without them the server would
 * re-resolve the selection against the kind's default scope.
 */
export function selectionScopeOf(
  pageQuery: Record<string, unknown>
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [param, value] of Object.entries(pageQuery)) {
    if (value != null) out[param] = String(value);
  }
  return out;
}

/** The rows a bulk delete took, which is what its Undo puts back. */
export type BulkRemoved = { deleted: number; ids: number[] };

/** The generic calls every entity kind supports, each taking the client that makes it. */
export type EntityApi<Patch = PatchOf[EntityKind]> = {
  /** Patches any subset of a row's fields; resolves to the row as the API echoes it. */
  patch: (
    api: ApiClient,
    id: number,
    body: Patch
  ) => Promise<Record<string, unknown> | ActionError>;
  remove: (api: ApiClient, id: number) => Promise<{ ok: true } | ActionError>;
};

/**
 * The additional calls the table kinds (everything but project) support.
 * `Patch` and `BulkPatch` come straight from the generated OpenAPI request
 * bodies so compile-time typecheck catches any field drift.
 */
export type TableEntityApi<
  Row,
  New,
  Patch,
  BulkPatch,
  Query = Record<string, unknown>,
  PageRow = Row,
> = EntityApi<Patch> & {
  create: (api: ApiClient, payload: New) => Promise<Row | ActionError>;
  bulkPatch: (
    api: ApiClient,
    projectId: number,
    selection: BulkSelection,
    patch: BulkPatch,
    /** Leaves alone every row that no longer holds these values. */
    expected?: BulkPatch
  ) => Promise<BulkPatched | ActionError>;
  bulkRemove: (
    api: ApiClient,
    projectId: number,
    selection: BulkSelection
  ) => Promise<BulkRemoved | ActionError>;
  bulkSetLabels: (
    api: ApiClient,
    projectId: number,
    selection: BulkSelection,
    labels: BulkLabelChange
  ) => Promise<BulkLabelled | ActionError>;
  bulkMove: (
    api: ApiClient,
    projectId: number,
    selection: BulkSelection,
    targetProjectId: number
  ) => Promise<({ moved: number } & MoveReport) | ActionError>;
  move: (
    api: ApiClient,
    id: number,
    projectId: number
  ) => Promise<MoveReport | ActionError>;
  /** The custom field values moving one row into `projectId` would drop. */
  movePreview: (
    api: ApiClient,
    id: number,
    projectId: number
  ) => Promise<MovePreview | ActionError>;
  /** The custom field values moving a selection into `targetProjectId` would drop. */
  bulkMovePreview: (
    api: ApiClient,
    projectId: number,
    selection: BulkSelection,
    targetProjectId: number
  ) => Promise<MovePreview | ActionError>;
  setLabels: (
    api: ApiClient,
    id: number,
    input: { labelIds?: number[]; names?: string[] }
  ) => Promise<Label[] | ActionError>;
  /** Fetches one page of rows the server has already filtered and sorted. */
  page: (
    api: ApiClient,
    projectId: number,
    query: Query & { page: number; pageSize?: number }
  ) => Promise<PageResult<PageRow> | ActionError>;
};

export type RowOf = {
  collection: CreatedCollection;
  track: CreatedTrack;
  session: CreatedSession;
};

export type NewOf = {
  collection: NewCollection;
  track: NewTrack;
  session: NewSession;
};

export type PatchOf = {
  project: ProjectPatch;
  collection: CollectionPatch;
  track: TrackPatch;
  session: SessionPatch;
};

export type BulkPatchOf = {
  collection: CollectionBulkPatch;
  track: TrackBulkPatch;
  session: SessionBulkPatch;
};

/** A kind's `page` query params, before the `TableEntityApi.page` default of `Record<string, unknown>`. */
export type QueryOf = {
  collection: CollectionsPageQuery;
  track: TracksPageQuery;
  session: SessionsPageQuery;
};

/** A kind's `page` row, before the `TableEntityApi.page` default of `RowOf[K]`. */
export type PageRowOf = {
  collection: ListCollection;
  track: ListTrack;
  session: ListSession;
};

/**
 * The API calls for every entity kind, keyed the same way as `ENTITIES` in
 * `entities/index.ts`. `project` has no table operations; the other three are
 * {@link TableEntityApi}.
 */
export const ENTITY_API = {
  project: projectApi,
  collection: collectionApi,
  track: trackApi,
  session: sessionApi,
} as const satisfies {
  [K in EntityKind]: K extends TableEntityKind
    ? TableEntityApi<
        RowOf[K],
        NewOf[K],
        PatchOf[K],
        BulkPatchOf[K],
        QueryOf[K],
        PageRowOf[K]
      >
    : EntityApi<PatchOf[K]>;
};
