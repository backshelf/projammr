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

const cachedEffectiveSettings = mock();
const cachedSavedViews = mock(async () => []);
const getProjectCounts = mock<
  (projectId: number) => Promise<ProjectCounts | ActionError>
>(async () => ({
  activeTracks: 0,
  archivedTracks: 0,
  archivedCollections: 0,
  activeSessions: 0,
}));
const getTracksPageForProject = mock(async () => ({
  rows: [],
  rowCount: 0,
  page: 1,
  pageSize: 50,
}));

const realProjects = await import("@/actions/projects");
mock.module("@/actions/projects", () => ({
  ...realProjects,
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
  cachedProject: mock(async () => ({ id: 1, name: "P", role: "editor" })),
  cachedRelationTypes: mock(async () => []),
  cachedSavedViews,
  cachedStatuses: mock(async () => []),
}));

const { default: EntityList, defaultViewTarget } = await import("./index");
const { ENTITY_LISTS } = await import("./lists");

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

describe("collectionList.archived", () => {
  it("has its own page and counts archived collections", async () => {
    getProjectCounts.mockResolvedValue({
      activeTracks: 10,
      archivedTracks: 4,
      archivedCollections: 2,
      activeSessions: 6,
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
