import type { ActionError, ProjectCounts } from "@workspace/api/api";
import { entityModule } from "@/entities";
import { effectiveSettings } from "@/lib/settings/effective";
import { beforeEach, describe, expect, it, mock } from "bun:test";

mock.module("server-only", () => ({}));
mock.module("next/navigation", () => ({
  redirect: () => {
    throw new Error("NEXT_REDIRECT");
  },
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
  useRouter: () => ({ push: mock(), replace: mock(), refresh: mock() }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({}),
}));

let role = "editor";
const cachedEffectiveSettings = mock();
const cachedSavedViews = mock(async () => []);
const getProjectCounts = mock<
  (projectId: number) => Promise<ProjectCounts | ActionError>
>(async () => ({
  activeTracks: 0,
  archivedTracks: 0,
  archivedCollections: 0,
  activeSessions: 0,
  unassignedSets: 0,
  missingSamples: 0,
  hasSets: false,
}));
const getTracksPageForProject = mock(async () => ({
  rows: [],
  rowCount: 0,
  page: 1,
  pageSize: 50,
}));

const getCollectionSummaries = mock(async () => [
  { id: 1, title: "Night EP", archivedAt: null },
  { id: 2, title: "Old LP", archivedAt: "2026-09-01T00:00:00Z" },
  { id: 3, title: "Older LP", archivedAt: "2026-08-01T00:00:00Z" },
]);

const realProjects = await import("@/actions/projects");
mock.module("@/actions/projects", () => ({
  ...realProjects,
  getCollectionSummaries,
  getProjectCounts,
}));
const realTracks = await import("@/actions/tracks");
mock.module("@/actions/tracks", () => ({
  ...realTracks,
  getTracksPageForProject,
  getTrackSummaries: mock(async () => []),
}));
mock.module("@/lib/settings/server", () => ({ cachedEffectiveSettings }));
mock.module("@/lib/server-data", () => ({
  cachedCustomFields: mock(async () => []),
  cachedLabels: mock(async () => []),
  cachedMe: mock(async () => ({ id: "u1" })),
  cachedPriorityLevels: mock(async () => []),
  cachedProject: mock(async () => ({ id: 1, name: "P", role })),
  cachedRelationTypes: mock(async () => []),
  cachedSavedViews,
  cachedStatuses: mock(async () => []),
}));

const { default: EntityList, defaultViewTarget } = await import("./index");
const { ENTITY_LISTS } = await import("./lists");
const { listCopy } = await import("./copy");
const { narrowsRows } = await import("@/lib/table-params");

beforeEach(() => {
  cachedEffectiveSettings.mockReset();
  cachedSavedViews.mockReset();
  cachedSavedViews.mockResolvedValue([]);
  getProjectCounts.mockReset();
  getProjectCounts.mockResolvedValue({
    activeTracks: 0,
    archivedTracks: 0,
    archivedCollections: 0,
    activeSessions: 0,
    unassignedSets: 0,
    missingSamples: 0,
    hasSets: false,
  });
  getTracksPageForProject.mockClear();
});

describe("EntityList defaultViewTarget", () => {
  it("only appends tables.archived for tracks, the kind it is a setting of (avoiding spurious 307s on collections/sessions)", async () => {
    cachedEffectiveSettings.mockResolvedValue(
      effectiveSettings({ "tables.archived": "include" }, "v1")
    );

    const collectionTarget = await defaultViewTarget(
      "collection",
      entityModule("collection"),
      ENTITY_LISTS.collection,
      7,
      "live"
    );
    const sessionTarget = await defaultViewTarget(
      "session",
      entityModule("session"),
      ENTITY_LISTS.session,
      7,
      "live"
    );
    const trackTarget = await defaultViewTarget(
      "track",
      entityModule("track"),
      ENTITY_LISTS.track,
      7,
      "live"
    );

    expect(collectionTarget).toBe("/project/7/collection/all?view=list");
    expect(sessionTarget).toBe("/project/7/session/all?view=list");
    expect(trackTarget).toBe("/project/7/track/all?view=list&archived=include");
  });

  it("derives per-kind sort/view defaults from EntityListConfig.defaultQuery", async () => {
    cachedEffectiveSettings.mockResolvedValue(
      effectiveSettings(
        {
          "tables.collectionSort": "title.asc",
          "tables.collectionView": "board",
          "tables.sessionSort": "updatedAt.desc",
        },
        "v1"
      )
    );

    const collectionTarget = await defaultViewTarget(
      "collection",
      entityModule("collection"),
      ENTITY_LISTS.collection,
      7,
      "live"
    );
    const sessionTarget = await defaultViewTarget(
      "session",
      entityModule("session"),
      ENTITY_LISTS.session,
      7,
      "live"
    );

    expect(collectionTarget).toBe(
      "/project/7/collection/all?sort=title.asc&view=board"
    );
    expect(sessionTarget).toBe(
      "/project/7/session/all?sort=updatedAt.desc&view=list"
    );
  });

  it("skips the paginated list query when view=board and runs it when view=list", async () => {
    cachedEffectiveSettings.mockResolvedValue(effectiveSettings({}, "v1"));

    await EntityList({
      kind: "track",
      projectId: 7,
      query: { view: "board" },
      searchParams: { view: "board" },
    });
    expect(getTracksPageForProject).not.toHaveBeenCalled();

    await EntityList({
      kind: "track",
      projectId: 7,
      query: { view: "list" },
      searchParams: { view: "list" },
    });
    expect(getTracksPageForProject).toHaveBeenCalledTimes(1);
  });

  it("wraps the PageHead action row so ArchivedLink, ViewSwitcher, and New button do not overflow narrow phones", async () => {
    cachedEffectiveSettings.mockResolvedValue(effectiveSettings({}, "v1"));

    const tree = await EntityList({
      kind: "track",
      projectId: 7,
      query: { view: "list" },
      searchParams: { view: "list" },
    });
    // The page sits in the audio import that takes files dropped on it.
    const pageHead = (
      tree.props as {
        children: {
          props: {
            children: Array<{
              props?: { action?: { props?: { className?: string } } };
            }>;
          };
        };
      }
    ).children.props.children[0];
    const actionClassName = pageHead?.props?.action?.props?.className ?? "";
    expect(actionClassName.split(/\s+/)).toContain("flex-wrap");
  });
});

describe("the New button", () => {
  const linksTo = (node: unknown, href: string): boolean => {
    if (Array.isArray(node)) return node.some((child) => linksTo(child, href));
    if (typeof node !== "object" || node === null) return false;
    const { props } = node as { props?: Record<string, unknown> };
    if (!props) return false;
    return (
      props.href === href ||
      linksTo(props.children, href) ||
      linksTo(props.action, href)
    );
  };

  it("is there for an editor and not for a viewer", async () => {
    cachedEffectiveSettings.mockResolvedValue(effectiveSettings({}, "v1"));
    const offers = async (kind: "track" | "collection") =>
      linksTo(
        await EntityList({
          kind,
          projectId: 7,
          query: { view: "board" },
          searchParams: { view: "board" },
        }),
        `/project/7/${kind}/new`
      );
    for (const kind of ["track", "collection"] as const) {
      role = "editor";
      expect(await offers(kind)).toBe(true);
      role = "viewer";
      expect(await offers(kind)).toBe(false);
    }
    role = "editor";
  });
});

describe("list size", () => {
  it("counts a searched list against the whole of its scope", async () => {
    getProjectCounts.mockResolvedValue({
      activeTracks: 10,
      archivedTracks: 4,
      archivedCollections: 0,
      activeSessions: 6,
      unassignedSets: 0,
      missingSamples: 0,
      hasSets: true,
    });
    expect(await ENTITY_LISTS.track.total(7)).toBe(10);
    expect(await ENTITY_LISTS.track.total(7, "include")).toBe(14);
    expect(await ENTITY_LISTS.session.total(7)).toBe(6);

    const lede = (count: number, total?: number) =>
      listCopy(entityModule("track"), ENTITY_LISTS.track, "Demo", count, total)
        .lede;
    expect(lede(10)).toBe("Every track in Demo — 10 tracks.");
    expect(lede(0, 10)).toBe("Every track in Demo — 0 of 10 tracks.");
    expect(narrowsRows({ sort: "title.asc", view: "board" })).toBe(false);
    expect(narrowsRows({ q: "zzz" })).toBe(true);
    expect(narrowsRows({ status: 3 })).toBe(true);
  });
});

describe("collectionList.total", () => {
  it("counts the archived scope the list is in", async () => {
    const { total } = ENTITY_LISTS.collection;
    expect(await total(7)).toBe(1);
    expect(await total(7, "only")).toBe(2);
    expect(await total(7, "include")).toBe(3);
  });
});

describe("collectionList.archived", () => {
  it("has its own page and counts archived collections", async () => {
    getProjectCounts.mockResolvedValue({
      activeTracks: 10,
      archivedTracks: 4,
      archivedCollections: 2,
      activeSessions: 6,
      unassignedSets: 0,
      missingSamples: 0,
      hasSets: true,
    });
    const { archived } = ENTITY_LISTS.collection;
    expect(archived!.route).toEqual({ kind: "collection-archived" });
    expect(await archived!.count(7)).toBe(2);
  });
});

describe("trackList.archived.count", () => {
  it("reads archivedTracks from getProjectCounts without calling getTracksPageForProject", async () => {
    getProjectCounts.mockResolvedValue({
      activeTracks: 10,
      archivedTracks: 4,
      archivedCollections: 0,
      activeSessions: 6,
      unassignedSets: 0,
      missingSamples: 0,
      hasSets: true,
    });

    const count = await ENTITY_LISTS.track.archived!.count(7);

    expect(count).toBe(4);
    expect(getProjectCounts).toHaveBeenCalledTimes(1);
    expect(getProjectCounts).toHaveBeenCalledWith(7);
    expect(getTracksPageForProject).not.toHaveBeenCalled();
  });

  it("falls back to 0 when getProjectCounts returns an ActionError", async () => {
    getProjectCounts.mockResolvedValue({
      error: "Failed to fetch project counts",
    });

    const count = await ENTITY_LISTS.track.archived!.count(7);

    expect(count).toBe(0);
    expect(getTracksPageForProject).not.toHaveBeenCalled();
  });
});
