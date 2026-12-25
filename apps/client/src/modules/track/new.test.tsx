import { afterEach, describe, expect, it, mock } from "bun:test";

class NotFoundError extends Error {
  constructor() {
    super("NEXT_NOT_FOUND");
  }
}

mock.module("server-only", () => ({}));
mock.module("next/navigation", () => ({
  notFound: () => {
    throw new NotFoundError();
  },
  redirect: () => {
    throw new Error("NEXT_REDIRECT");
  },
  useRouter: () => ({ push: mock(), replace: mock(), refresh: mock() }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({}),
  unstable_rethrow: (e: unknown) => {
    throw e;
  },
}));

const cachedProject = mock();
const cachedCustomFields = mock(async () => []);
const cachedCollection = mock();
const cachedTrack = mock();
const cachedSession = mock();
const cachedRepo = mock();

mock.module("@/lib/server-data", () => ({
  cachedProject,
  cachedCustomFields,
  cachedCollectionSummaries: mock(async () => []),
  cachedCollection,
  cachedTrack,
  cachedSession,
  cachedRepo,
}));

const getCollection = mock();
const getTrack = mock();
const getStatuses = mock(async () => []);
const getSessionDaws = mock(async () => []);

mock.module("@/components/forms/TrackForm", () => ({ TrackForm: () => null }));
mock.module("@/components/forms/SessionForm", () => ({
  SessionForm: () => null,
}));
mock.module("@/components/forms/CollectionForm", () => ({
  CollectionForm: () => null,
}));
mock.module("@/modules/entity-list", () => ({ default: () => null }));
mock.module("@/modules/track/page", () => ({ default: () => null }));
mock.module("@/modules/collection/page", () => ({ default: () => null }));
mock.module("@/modules/session/page", () => ({ default: () => null }));
mock.module("@/modules/session/history", () => ({ default: () => null }));
mock.module("@/modules/project/page", () => ({ default: () => null }));
mock.module("@/modules/project/plugins", () => ({ default: () => null }));
mock.module("@/modules/project/repo", () => ({ default: () => null }));
mock.module("@/modules/project/repos", () => ({ default: () => null }));
mock.module("@/modules/project/samples", () => ({ default: () => null }));
mock.module("@/modules/project/trash", () => ({ default: () => null }));
mock.module("@/actions/collections", () => ({ getCollection }));
mock.module("@/actions/tracks", () => ({ getTrack }));
mock.module("@/actions/statuses", () => ({ getStatuses }));
mock.module("@/actions/projects", () => ({ getSessionDaws }));

const { default: NewTrack } = await import("./new");
const { default: NewSession } = await import("../session/new");
const { default: NewCollection } = await import("../collection/new");
const { trackRoutes } = await import("./index");
const { collectionRoutes } = await import("../collection/index");
const { sessionRoutes } = await import("../session/index");
const { projectRoutes } = await import("../project/index");

afterEach(() => {
  cachedProject.mockReset();
  cachedCollection.mockReset();
  cachedTrack.mockReset();
  cachedSession.mockReset();
  cachedRepo.mockReset();
  getCollection.mockReset();
  getTrack.mockReset();
});

const { ViewerCannotAdd } =
  await import("@/components/project/ViewerCannotAdd");

describe("cross-project ownership and editor gates on /new modules and loadTitle", () => {
  it("tells a viewer why they cannot add a track, a session or a collection", async () => {
    cachedProject.mockResolvedValue({ id: 1, name: "P1", role: "viewer" });

    for (const [page, kind] of [
      [await NewTrack({ projectId: 1 }), "track"],
      [await NewSession({ projectId: 1 }), "session"],
      [await NewCollection({ projectId: 1 }), "collection"],
    ] as const) {
      expect(page.type).toBe(ViewerCannotAdd);
      expect(page.props).toEqual({ kind, projectId: 1 });
    }
  });

  it("calls notFound() when NewTrack or NewSession receives a collection or track from another project or mismatched collection", async () => {
    cachedProject.mockResolvedValue({ id: 1, name: "P1", role: "editor" });
    getCollection.mockResolvedValue({
      id: 10,
      projectId: 2,
      title: "Other project album",
    });

    await expect(NewTrack({ projectId: 1, collectionId: 10 })).rejects.toThrow(
      "NEXT_NOT_FOUND"
    );

    // Track in project 1, but not belonging to collectionId 5.
    getCollection.mockResolvedValue({ id: 5, projectId: 1, title: "Album A" });
    getTrack.mockResolvedValue({
      id: 20,
      projectId: 1,
      title: "Track in Album B",
      collections: [{ id: 6 }],
    });

    await expect(
      NewSession({ projectId: 1, collectionId: 5, trackId: 20 })
    ).rejects.toThrow("NEXT_NOT_FOUND");
  });

  it("returns undefined from loadTitle when the entity belongs to a different project", async () => {
    cachedTrack.mockResolvedValue({ id: 9, projectId: 2, title: "Secret" });
    cachedCollection.mockResolvedValue({
      id: 8,
      projectId: 2,
      title: "Secret",
    });
    cachedSession.mockResolvedValue({ id: 7, projectId: 2, name: "Secret" });
    cachedRepo.mockResolvedValue({ id: 6, projectId: 2, name: "Secret" });

    expect(
      await trackRoutes.track.loadTitle?.({
        kind: "track",
        projectId: 1,
        trackId: 9,
      })
    ).toBeUndefined();
    expect(
      await collectionRoutes.collection.loadTitle?.({
        kind: "collection",
        projectId: 1,
        collectionId: 8,
      })
    ).toBeUndefined();
    expect(
      await sessionRoutes.session.loadTitle?.({
        kind: "session",
        projectId: 1,
        sessionId: 7,
      })
    ).toBeUndefined();
    expect(
      await sessionRoutes["session-history"].loadTitle?.({
        kind: "session-history",
        projectId: 1,
        sessionId: 7,
      })
    ).toBeUndefined();
    expect(
      await projectRoutes.repo.loadTitle?.({
        kind: "repo",
        projectId: 1,
        repoId: 6,
      })
    ).toBeUndefined();

    // Same-project entities return their title.
    cachedTrack.mockResolvedValue({ id: 9, projectId: 1, title: "Owned" });
    expect(
      await trackRoutes.track.loadTitle?.({
        kind: "track",
        projectId: 1,
        trackId: 9,
      })
    ).toBe("Owned");
  });
});
