import { TABLE_ENTITY_APIS } from "@/entities/table-api";
import {
  customFieldFilters,
  declaredFilters,
  type TableSearchParams,
} from "@/lib/table-params";
import type { ApiClient } from "@workspace/api/lib/authed-client";
import { COLLECTION_FILTER_PARAMS } from "@workspace/api/lib/enums";
import { toActionResult } from "@workspace/api/lib/action-result";
import type { ActionError, CollectionsPageQuery } from "@workspace/api/api";

/**
 * The `/collections/paginated` query for one view: every filter the route
 * declares and every custom field filter, dropped of `page` (which
 * {@link collectionApi.page} adds beside it). Collection tables have no scope,
 * so it takes the view alone.
 */
export function pageQueryOf(
  view: TableSearchParams
): Omit<CollectionsPageQuery, "page"> {
  return {
    q: view.q,
    sort: view.sort,
    groupBy: view.group,
    ...declaredFilters(view, COLLECTION_FILTER_PARAMS),
    ...customFieldFilters(view),
  };
}

export const collectionApi = TABLE_ENTITY_APIS.collections;

/**
 * Adds tracks to a collection. The bulk endpoint covers the single case, so
 * every "add to collection" path in the app is this one call.
 */
export async function linkTracks(
  api: ApiClient,
  collectionId: number,
  trackIds: number[]
): Promise<{ added: number } | ActionError> {
  const res = await api.POST("/api/collections/{id}/tracks/bulk", {
    params: { path: { id: String(collectionId) } },
    body: { trackIds },
  });

  return toActionResult(res, "Failed to add tracks to collection");
}

/** Takes tracks out of a collection; answers its running order from before. */
export async function unlinkTracks(
  api: ApiClient,
  collectionId: number,
  trackIds: number[]
): Promise<
  { removed: { trackId: number }[]; previousOrder: number[] } | ActionError
> {
  const res = await api.DELETE("/api/collections/{id}/tracks/bulk", {
    params: { path: { id: String(collectionId) } },
    body: { trackIds },
  });

  return toActionResult(res, "Failed to remove tracks from the collection");
}

/** Numbers a collection's tracks 1 to N in the order `trackIds` gives. */
export async function setTrackOrder(
  api: ApiClient,
  collectionId: number,
  trackIds: number[]
): Promise<{ count: number } | ActionError> {
  const res = await api.PUT("/api/collections/{id}/tracks/order", {
    params: { path: { id: String(collectionId) } },
    body: { trackIds },
  });

  return toActionResult(res, "Failed to save the running order");
}
