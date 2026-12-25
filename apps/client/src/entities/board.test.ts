import type { TableSearchParams } from "@/lib/table-params";
import { beforeEach, describe, expect, it, mock } from "bun:test";
import { existsSync } from "node:fs";
import path from "node:path";

mock.module("server-only", () => ({}));
const browserGet = mock();
mock.module("@/lib/browser-api", () => ({
  browserApi: {
    GET: browserGet,
    POST: mock(),
    PATCH: mock(),
    PUT: mock(),
    DELETE: mock(),
  },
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
  browserGet.mockReset();
});

describe("board fetchPage via browserApi", () => {
  it("keeps src/entities/ free of server-only list.ts modules", () => {
    expect(
      existsSync(path.join(import.meta.dirname, "collection/list.ts"))
    ).toBe(false);
    expect(existsSync(path.join(import.meta.dirname, "track/list.ts"))).toBe(
      false
    );
    expect(existsSync(path.join(import.meta.dirname, "session/list.ts"))).toBe(
      false
    );
  });

  it("calls browserApi GET for tracks, forwarding filters and letting collection scope override URL collection", async () => {
    browserGet.mockResolvedValue({
      data: {
        rows: [{ id: 1 }],
        rowCount: 1,
        page: 2,
        pageSize: 50,
      },
      response: new Response(null, { status: 200 }),
    });

    const result = await trackTable.board.fetchPage(
      3,
      query({ q: "demo", collection: 9, label: 4, artist: "Ana" }),
      { collectionId: 5, collections: [] }
    );

    expect(browserGet).toHaveBeenCalledWith(
      "/api/projects/{id}/tracks/paginated",
      {
        params: {
          path: { id: "3" },
          query: expect.objectContaining({
            page: 2,
            pageSize: 50,
            status: 7,
            collection: 5,
            q: "demo",
            label: 4,
            artist: "Ana",
          }),
        },
      }
    );
    expect<unknown>(result).toEqual({ rows: [{ id: 1 }], rowCount: 1 });
  });

  it("calls browserApi GET for collections, forwarding only supported filters and returning action errors", async () => {
    browserGet.mockResolvedValue({
      error: { error: "Failed to load collections" },
      response: new Response(null, { status: 500 }),
    });

    const result = await collectionTable.board.fetchPage(
      3,
      query({ q: "ep", label: 4, artist: "Ana" }),
      {}
    );
    expect(result).toEqual({
      error: "Failed to load collections",
      status: 500,
    });
    expect(browserGet).toHaveBeenCalledWith(
      "/api/projects/{id}/collections/paginated",
      {
        params: {
          path: { id: "3" },
          query: expect.objectContaining({
            page: 2,
            pageSize: 50,
            status: 7,
            q: "ep",
          }),
        },
      }
    );
  });

  it("singularizes collection board card track count", () => {
    const one = collectionTable.board.toCard({
      id: 1,
      title: "Single",
      tracks: [{ id: 10 }],
      image: null,
      priority: { id: 1, name: "Normal", rank: 1, colour: null },
    } as never);
    const two = collectionTable.board.toCard({
      id: 2,
      title: "EP",
      tracks: [{ id: 10 }, { id: 11 }],
      image: null,
      priority: { id: 1, name: "Normal", rank: 1, colour: null },
    } as never);

    expect(one.subtitle).toBe("1 track");
    expect(two.subtitle).toBe("2 tracks");
  });
});
