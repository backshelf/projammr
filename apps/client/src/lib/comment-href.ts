import { ENTITIES } from "@/entities";
import { SET_COMMENT_PARAM } from "@/lib/set-comment";
import { hrefFromParsedRoute } from "@/lib/utils";
import type { EntityKind } from "@workspace/api/api";

/**
 * Where a comment is read: a track's page on the version and at the moment it
 * was left on, else the comments of the page it is about. A set linked to a
 * track opens in the track's studio drawer, which the session page redirects to
 * with the comment to show.
 */
export function commentHref(
  comment: {
    id: number;
    entityType: EntityKind;
    entityId: number;
    version: number | null;
    positionMs: number | null;
  },
  projectId: number
): string {
  const page = hrefFromParsedRoute(
    ENTITIES[comment.entityType].pageRoute(comment.entityId, {}),
    projectId
  );
  if (comment.entityType === "track") {
    const params = new URLSearchParams();
    if (comment.version !== null) {
      params.set("version", String(comment.version));
    }
    if (comment.positionMs !== null) {
      params.set("t", String(Math.floor(comment.positionMs / 1000)));
    }
    params.set("comment", String(comment.id));
    return `${page}?${params}`;
  }
  const asked =
    comment.entityType === "session"
      ? `?${SET_COMMENT_PARAM}=${comment.id}`
      : "";
  return `${page}${asked}#comments`;
}
