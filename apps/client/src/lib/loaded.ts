import {
  isActionError,
  isNotFound,
  type ActionError,
} from "@workspace/api/lib/action-result";
import { notFound, redirect } from "next/navigation";

/**
 * Routes a 401 response through `/auth/recover` so any stale versionless
 * `session_data` cookie is cleared against the live API before landing on
 * `/sign-in`. Returns normally for non-401 errors so inline error surfaces can
 * render in place.
 */
export function redirectIfUnauthorized(error: ActionError): void {
  if (error.status === 401) redirect("/auth/recover");
}

/**
 * Unwraps a critical read. An unauthorized response routes through
 * `/auth/recover` so any stale versionless `session_data` cookie is cleared
 * against the live API before landing on `/sign-in`; a missing or forbidden
 * row renders the segment's not-found state; any other failure throws to its
 * error boundary, which can retry. Neither call returns.
 */
export function loaded<T>(result: T | ActionError): T {
  if (!isActionError(result)) return result;
  redirectIfUnauthorized(result);
  if (isNotFound(result)) notFound();
  throw new Error(result.error);
}

type ProjectOwned = {
  projectId: number;
  trackId?: number | null;
  collections?: readonly { id: number }[] | null;
  track?: { collections?: readonly { id: number }[] | null } | null;
};

/**
 * Unwraps a project-scoped read and verifies it belongs to the URL's project
 * (and, when the URL names a parent collection or track, that the row sits
 * under that parent). Any mismatch renders the segment's not-found state.
 */
export function loadedInProject<T extends ProjectOwned>(
  result: T | ActionError,
  projectId: number,
  parents?: { collectionId?: number; trackId?: number }
): T {
  const entity = loaded(result);
  if (entity.projectId !== projectId) notFound();
  if (parents?.trackId !== undefined && entity.trackId !== parents.trackId) {
    notFound();
  }
  if (parents?.collectionId !== undefined) {
    const collections = entity.collections ?? entity.track?.collections;
    if (!collections?.some((c) => c.id === parents.collectionId)) {
      notFound();
    }
  }
  return entity;
}
