import type { TableSearchParams } from "@/lib/table-params";
import { beforeEach, describe, expect, it, mock } from "bun:test";

mock.module("server-only", () => ({}));
const realTracks = await import("@/actions/tracks");
const realProjects = await import("@/actions/projects");

const getTracksPageForProject = mock();
mock.module("@/actions/tracks", () => ({
  ...realTracks,
  getTracksPageForProject,
}));

const getCollectionsPageForProject = mock();
mock.module("@/actions/projects", () => ({
  ...realProjects,
  getCollectionsPageForProject,
}));

mock.module("next/navigation", () => ({
  useRouter: mock(() => ({ refresh: mock() })),
  usePathname: mock(),
  useParams: mock(() => ({})),
  useSearchParams: mock(() => new URLSearchParams()),
}));

const { collectionTable } = await import("./collection/table");
const { trackTable } = await import("./track/table");

const query = (filters: TableSearchParams) => ({
  page: 2,
  pageSize: 50,
  status: 7,
  filters,
});

beforeEach(() => {
  getTracksPageForProject.mockReset();
  getCollectionsPageForProject.mockReset();
});

describe("board fetchPage", () => {
  it("forwards filters and lets a collection scope override a URL collection filter on tracks", async () => {
    getTracksPageForProject.mockResolvedValue({
      rows: [{ id: 1 }],
      rowCount: 1,
      page: 2,
      pageSize: 50,
    });

    const result = await trackTable.board.fetchPage(
      3,
      query({ q: "demo", collection: 9, label: 4, artist: "Ana" }),
      { collectionId: 5, collections: [] }
    );

    expect(getTracksPageForProject).toHaveBeenCalledWith(
      3,
      expect.objectContaining({
        page: 2,
        pageSize: 50,
        status: 7,
        collection: 5,
        q: "demo",
        label: 4,
        artist: "Ana",
      })
    );
    expect<unknown>(result).toEqual({ rows: [{ id: 1 }], rowCount: 1 });
  });

  it("forwards only supported filters for collections and preserves action errors", async () => {
    const error = { error: "Failed to load collections" };
    getCollectionsPageForProject.mockResolvedValue(error);

    expect(
      await collectionTable.board.fetchPage(
        3,
        query({ q: "ep", label: 4, artist: "Ana" })
      )
    ).toBe(error);
    expect(getCollectionsPageForProject).toHaveBeenCalledWith(3, {
      page: 2,
      pageSize: 50,
      status: 7,
      q: "ep",
    });
  });
});
