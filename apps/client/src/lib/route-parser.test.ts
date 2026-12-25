import { describe, expect, it } from "bun:test";
import { collectionRoutes } from "@/entities/collection/routes";
import { projectRoutes } from "@/entities/project/routes";
import { sessionRoutes } from "@/entities/session/routes";
import { trackRoutes } from "@/entities/track/routes";
import { parseRoute, routeSegments, type ParsedRoute } from "./route-parser";
import type { RouteDeclaration } from "./route-pattern";

const ALL_ROUTES: readonly RouteDeclaration[] = [
  ...projectRoutes,
  ...collectionRoutes,
  ...trackRoutes,
  ...sessionRoutes,
];

const VALID_PATHS = [
  "track/12",
  "collection/3/track/12",
  "collection/3",
  "collection/3/track/12/session/7",
  "collection/3/session/7",
  "track/12/session/7",
  "session/7",
  "track/new",
  "collection/3/track/new",
  "track/all",
  "track/archived",
  "collection/new",
  "collection/all",
  "session/new",
  "collection/3/session/new",
  "session/all",
  "feedback",
  "plugins",
  "samples",
  "repos",
  "repo/5",
  "trash",
  "session/7/history",
  "collection/3/track/12/session/7/history",
];

const ONE_OF_EVERY_KIND: readonly ParsedRoute[] = [
  { kind: "project" },
  { kind: "track", trackId: 12 },
  { kind: "track-new" },
  { kind: "track-all" },
  { kind: "track-archived" },
  { kind: "collection", collectionId: 3 },
  { kind: "collection-new" },
  { kind: "collection-all" },
  { kind: "collection-archived" },
  { kind: "session", sessionId: 7 },
  { kind: "session-new" },
  { kind: "session-all" },
  { kind: "session-history", sessionId: 7 },
  { kind: "feedback" },
  { kind: "plugins" },
  { kind: "samples" },
  { kind: "repos" },
  { kind: "repo", repoId: 5 },
  { kind: "trash" },
];

const MALFORMED_SEGMENTS: readonly string[][] = [
  ["track", "007"],
  ["track", "1e3"],
  ["track", "-5"],
  ["track", "0"],
  ["track", "1.5"],
  ["track", " 12"],
  ["track", "Infinity"],
  ["track", "99999999999999999999"],
  ["collection", "abc", "track", "12"],
  ["track", "12", "collection", "3"],
  ["collection", "all", "track", "12"],
  ["track", "12", "track", "13"],
  ["collection", "2", "settings"],
  ["settings"],
  ["settings", "labels"],
  ["session", "7", "plugins"],
  ["samples", "extra"],
  ["collection", "3", "track", "all"],
  ["repo"],
  ["repo", "0"],
  ["repo", "5", "extra"],
  ["repos", "extra"],
  ["trash", "extra"],
  ["session", "7", "repos"],
  ["session", "7", "repo", "5"],
];

describe("route-parser", () => {
  it("matches every valid URL shape uniquely and round-trips through routeSegments", () => {
    for (const path of VALID_PATHS) {
      const segments = path.split("/");
      const matches = ALL_ROUTES.filter(
        (route) => route.match(segments) !== null
      );
      expect(matches).toHaveLength(1);
      expect(routeSegments(parseRoute(segments)).join("/")).toBe(path);
    }
  });

  it("round-trips every ParsedRoute kind in reverse and declares each kind once", () => {
    const kinds = ALL_ROUTES.map((route) => route.kind);
    expect(new Set(kinds).size).toBe(kinds.length);

    for (const route of ONE_OF_EVERY_KIND) {
      expect(parseRoute(routeSegments(route))).toEqual(route);
    }
    expect(routeSegments({ kind: "not-found" })).toEqual([]);
  });

  it("rejects non-canonical ids, wrong hierarchy orders, and undeclared shapes as not-found", () => {
    for (const segments of MALFORMED_SEGMENTS) {
      expect(parseRoute(segments)).toEqual({ kind: "not-found" });
    }
  });

  it("preserves optional parent ids on session-history and distinguishes track/archived from track/:id", () => {
    expect(
      parseRoute(["collection", "3", "track", "12", "session", "7", "history"])
    ).toEqual({
      kind: "session-history",
      sessionId: 7,
      trackId: 12,
      collectionId: 3,
    });
    expect(parseRoute(["track", "archived"])).toEqual({
      kind: "track-archived",
    });
    expect(parseRoute(["track", "12"])).toEqual({
      kind: "track",
      trackId: 12,
      collectionId: undefined,
    });
  });
});
