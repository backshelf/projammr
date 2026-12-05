import { createTableEntityApi } from "@/entities/table-api";
import type { EntityTableScope } from "@/entities/table-types";
import { isDawId } from "@/lib/daw";
import { declaredFilters, type TableSearchParams } from "@/lib/table-params";
import type { ApiClient } from "@workspace/api/lib/authed-client";
import { SESSION_FILTER_PARAMS } from "@workspace/api/lib/enums";
import { toActionResult } from "@workspace/api/lib/action-result";
import type {
  ListSession,
  NewSession,
  Session,
  SessionsPageQuery,
} from "@workspace/api/api";

/**
 * The `/sessions/paginated` query for one view: every filter the route reads,
 * dropped of `page` (which {@link sessionApi.page} adds beside it). A scoped
 * table's own `trackId` wins over the view's `track` filter, the same
 * precedence the track pair lets `scope.collectionId` win over
 * `view.collection`. The route has no collection filter, so
 * `scope.collectionId` cannot be forwarded. The route hides an archived
 * track's sessions by default; a table scoped to one track is that track's
 * own list, so it asks for them whether or not the track is archived.
 */
export function pageQueryOf(
  view: TableSearchParams,
  scope?: EntityTableScope["session"]
): Omit<SessionsPageQuery, "page"> {
  return {
    q: view.q,
    sort: view.sort,
    groupBy: view.group,
    ...declaredFilters(view, SESSION_FILTER_PARAMS),
    // The server refuses a malformed DAW id with a 400; page 1's action drops
    // one the same way, so every page of the view agrees.
    daw: view.daw != null && isDawId(view.daw) ? view.daw : undefined,
    track: scope?.trackId ?? view.track,
    archived: scope?.trackId != null ? "include" : undefined,
  };
}

export const sessionApi = createTableEntityApi<
  Session,
  NewSession,
  SessionsPageQuery,
  ListSession
>({
  resource: "sessions",
  singular: "session",
});

/** Request body for atomically assigning a session to an existing or newly created track. */
export type AssignSessionBody =
  | { trackId: number }
  | {
      createTrack: {
        title: string;
        artists?: string[];
        statusId?: number;
        priorityId?: number;
        explicit?: boolean;
      };
    };

/**
 * Atomically assigns a session to an existing track or creates a new track
 * with the project's defaults and links the session as its main set.
 */
export async function assignSession(
  api: ApiClient,
  id: number,
  body: AssignSessionBody
) {
  const res = await api.POST("/api/sessions/{id}/assign", {
    params: { path: { id: String(id) } },
    body,
  });

  return toActionResult<NonNullable<typeof res.data>>(
    res,
    "Failed to assign session"
  );
}

/**
 * Unlinks a session from its track (`trackId: null`, `main: false`). When
 * `revertCreatedTrackId` is passed, the server removes that track in the same
 * transaction only if it is still untouched.
 */
export async function unassignSession(
  api: ApiClient,
  id: number,
  options: { revertCreatedTrackId?: number } = {}
) {
  const res = await api.POST("/api/sessions/{id}/unassign", {
    params: { path: { id: String(id) } },
    body: options,
  });

  return toActionResult<NonNullable<typeof res.data>>(
    res,
    "Failed to unassign session"
  );
}
