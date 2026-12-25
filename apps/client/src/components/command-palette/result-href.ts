import type { SearchResult } from "@/components/command-palette/use-search";
import { ENTITIES } from "@/entities";
import { SET_COMMENT_PARAM } from "@/lib/set-comment";
import { settingsHref } from "@/lib/settings/href";
import { hrefFromParsedRoute } from "@/lib/utils";

/** Where a search result in `projectId` navigates to when selected. */
export function resultHref(result: SearchResult, projectId: number): string {
  switch (result.type) {
    case "asset":
      return settingsHref({ section: "project", projectId, group: "assets" });
    case "repo":
      return hrefFromParsedRoute(
        { kind: "repo", repoId: result.id },
        projectId
      );
    case "plugin": {
      const base = hrefFromParsedRoute({ kind: "plugins" }, projectId);
      return `${base}?device=${encodeURIComponent(result.key ?? result.title)}`;
    }
    case "sample": {
      const base = hrefFromParsedRoute({ kind: "samples" }, projectId);
      return `${base}?sample=${encodeURIComponent(result.key ?? result.title)}`;
    }
    case "commit": {
      const sessionId = result.parentId;
      if (
        result.trackId != null &&
        sessionId != null &&
        result.saveId != null &&
        result.branch
      ) {
        const params = new URLSearchParams({
          studio: "history",
          session: String(sessionId),
          branch: result.branch,
          to: String(result.saveId),
        });
        if (result.commitKind === "checkpoint") params.set("checkpoints", "1");
        const base = hrefFromParsedRoute(
          { kind: "track", trackId: result.trackId },
          projectId
        );
        return `${base}?${params}`;
      }
      if (sessionId != null) {
        const base = hrefFromParsedRoute(
          { kind: "session-history", sessionId },
          projectId
        );
        return result.saveId != null ? `${base}?to=${result.saveId}` : base;
      }
      return hrefFromParsedRoute({ kind: "project" }, projectId);
    }
    case "comment": {
      const targetId = result.parentId ?? result.id;
      const targetType = result.parentType ?? "track";
      if (targetType === "project") {
        return `${hrefFromParsedRoute({ kind: "project" }, projectId)}#comments`;
      }
      if (targetType === "track") {
        const base = hrefFromParsedRoute(
          { kind: "track", trackId: targetId },
          projectId
        );
        const params = new URLSearchParams();
        if (result.audioVersion != null) {
          params.set("version", String(result.audioVersion));
        }
        if (result.positionMs != null) {
          params.set("t", String(Math.floor(result.positionMs / 1000)));
        }
        params.set("comment", String(result.id));
        const qs = params.toString();
        return qs ? `${base}?${qs}` : `${base}#comments`;
      }
      // A set linked to a track opens in the track's studio drawer, which the
      // session page redirects to with the comment to show.
      const asked =
        targetType === "session" ? `?${SET_COMMENT_PARAM}=${result.id}` : "";
      return `${hrefFromParsedRoute(
        ENTITIES[targetType].pageRoute(targetId, {}),
        projectId
      )}${asked}#comments`;
    }
    case "session":
      return hrefFromParsedRoute(
        ENTITIES.session.pageRoute(
          result.id,
          result.trackId != null ? { trackId: result.trackId } : {}
        ),
        projectId
      );
    case "track":
    case "collection":
      return hrefFromParsedRoute(
        ENTITIES[result.type].pageRoute(result.id, {}),
        projectId
      );
  }
}
