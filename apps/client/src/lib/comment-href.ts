import { ENTITIES } from "@/entities";
import { SET_COMMENT_PARAM } from "@/lib/set-comment";
import { hrefFromParsedRoute } from "@/lib/utils";
import type { EntityKind } from "@workspace/api/lib/enums";

/** The query param naming the comment to bring into view on its own page. */
export const COMMENT_PARAM = "comment";

/** The same for a comment on a track as a whole, where `comment` names one on a version. */
export const SONG_COMMENT_PARAM = "songComment";

/** What a comment is about, as every list of comments knows it. */
type CommentPlace = {
  type: EntityKind;
  id: number;
  /** The version it is on, for a comment on one version of a track. */
  version?: number | null;
  positionMs?: number | null;
};

/** The track's page at a version, and at a moment in it. */
export function versionHref(
  projectId: number,
  trackId: number,
  version: number,
  positionMs?: number | null
): string {
  const query = new URLSearchParams({ version: String(version) });
  if (positionMs != null) query.set("t", String(Math.floor(positionMs / 1000)));
  return `${hrefFromParsedRoute({ kind: "track", trackId }, projectId)}?${query}`;
}

/** Where a comment is read: its thread, at its version and its moment. */
export function commentHref(
  projectId: number,
  { type, id, version, positionMs }: CommentPlace,
  commentId: number
): string {
  if (type === "track" && version != null) {
    return `${versionHref(projectId, id, version, positionMs)}&${COMMENT_PARAM}=${commentId}`;
  }
  const page = hrefFromParsedRoute(ENTITIES[type].pageRoute(id, {}), projectId);
  // A set and a track as a whole name theirs apart from `comment`, since the
  // track's page can show a set in its studio drawer.
  const param =
    type === "session"
      ? SET_COMMENT_PARAM
      : type === "track"
        ? SONG_COMMENT_PARAM
        : COMMENT_PARAM;
  return `${page}?${param}=${commentId}`;
}
