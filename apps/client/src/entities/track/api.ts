import type { BulkSelection } from "@/entities/api";
import { createTableEntityApi } from "@/entities/table-api";
import type { EntityTableScope } from "@/entities/table-types";
import {
  customFieldFilters,
  declaredFilters,
  type TableSearchParams,
} from "@/lib/table-params";
import type { ApiClient } from "@workspace/api/lib/authed-client";
import { TRACK_FILTER_PARAMS } from "@workspace/api/lib/enums";
import {
  toActionOutcome,
  toActionResult,
} from "@workspace/api/lib/action-result";
import type {
  ActionError,
  ListTrack,
  NewTrack,
  Track,
  TracksPageQuery,
} from "@workspace/api/api";

/**
 * Which archived tracks a table asks for: the scope's own choice, else all of a
 * collection's (archived tracks keep their place there, flagged), else the
 * view's own `archived` query param, else live ones only.
 */
export function archivedScopeOf(
  scope?: EntityTableScope["track"],
  view?: Pick<TableSearchParams, "archived">
): TracksPageQuery["archived"] {
  if (scope?.archived) return scope.archived;
  if (scope?.collectionId != null) return "include";
  return view?.archived;
}

/**
 * The `/tracks/paginated` query for one view: every filter the route declares
 * and every custom field filter, dropped of `page` (which {@link trackApi.page}
 * adds beside it). A scoped table's own `collectionId` wins over the view's
 * `collection` filter, the same precedence the board's `fetchPage` applies.
 */
export function pageQueryOf(
  view: TableSearchParams,
  scope?: EntityTableScope["track"]
): Omit<TracksPageQuery, "page"> {
  return {
    archived: archivedScopeOf(scope, view),
    q: view.q,
    sort: view.sort,
    groupBy: view.group,
    ...declaredFilters(view, TRACK_FILTER_PARAMS),
    ...customFieldFilters(view),
    collection: scope?.collectionId ?? view.collection,
  };
}

export const trackApi = createTableEntityApi<
  Track,
  NewTrack,
  TracksPageQuery,
  ListTrack
>({
  resource: "tracks",
  singular: "track",
  prepareCreate: (payload) => ({
    ...payload,
    projectId: Number(payload.projectId),
  }),
});

/**
 * Archives (or unarchives) a selection of tracks. Answers only the tracks that
 * changed and the sessions on them.
 */
export async function requestTracksArchived(
  api: ApiClient,
  projectId: number,
  selection: BulkSelection,
  archived: boolean
): Promise<{ ids: number[]; sessionCount: number } | ActionError> {
  const body = { projectId: Number(projectId), selection } as never;
  const res = archived
    ? await api.POST("/api/tracks/bulk/archive", { body })
    : await api.POST("/api/tracks/bulk/unarchive", { body });

  return toActionResult(
    res,
    archived ? "Failed to archive tracks" : "Failed to unarchive tracks"
  );
}

/** Relate `fromTrackId` as a derivative of `toTrackId`, as one of the
 *  project's relation types. Another project's type is a 400. */
export async function addRelation(
  api: ApiClient,
  fromTrackId: number,
  toTrackId: number,
  relationTypeId: number
): Promise<{ ok: true } | ActionError> {
  const res = await api.POST("/api/tracks/{id}/relations", {
    params: { path: { id: String(fromTrackId) } },
    body: { toTrackId, relationTypeId },
  });

  return toActionOutcome(res, "Failed to add relation", { ok: true } as const);
}

/** Remove a relation touching `trackId`, by relation id. */
export async function removeRelation(
  api: ApiClient,
  trackId: number,
  relationId: number
): Promise<{ ok: true } | ActionError> {
  const res = await api.DELETE("/api/tracks/{id}/relations/{relationId}", {
    params: {
      path: { id: String(trackId), relationId: String(relationId) },
    },
  });

  return toActionOutcome(res, "Failed to remove relation", {
    ok: true,
  } as const);
}
