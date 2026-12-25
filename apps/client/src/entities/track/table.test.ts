import { beforeEach, describe, expect, it, mock } from "bun:test";
import type { ListTrack } from "@workspace/api/api";

mock.module("server-only", () => ({}));
const realArchive = await import("@/entities/track/archive");
const archiveTracks = mock();
const unarchiveTracks = mock();
mock.module("@/entities/track/archive", () => ({
  ...realArchive,
  archiveTracks,
  unarchiveTracks,
}));
mock.module("next/navigation", () => ({
  useRouter: mock(() => ({ refresh: mock() })),
  usePathname: mock(),
  useParams: mock(() => ({})),
  useSearchParams: mock(() => new URLSearchParams()),
}));

const { COLLECTION_TRACK_CARD_FIELDS, trackTable, trackTableActions } =
  await import("./table");
const { cardFieldsFrom } =
  await import("@/components/tables/cards/card-fields");
const { trackColumns } = await import("./columns");
const { selectionScopeOf } = await import("@/entities/api");

const router = { refresh: mock() };
const live = { id: 1, title: "Live one", archivedAt: null } as ListTrack;
const archived = {
  id: 2,
  title: "Archived one",
  archivedAt: "2026-09-01T00:00:00.000Z",
} as ListTrack;

const action = (id: string) => {
  const found = trackTableActions(7, [live, archived], router as never).find(
    (a) => a.id === id
  );
  if (!found) throw new Error(`no ${id} action`);
  return found;
};

beforeEach(() => {
  archiveTracks.mockReset();
  unarchiveTracks.mockReset();
});

describe("track table scopes", () => {
  const scopeOf = (scope?: Parameters<typeof trackTable.pageQuery>[1]) =>
    selectionScopeOf(trackTable.pageQuery({}, scope));

  it("includes archived tracks in a collection scope unless overridden, and omits archived on live lists", () => {
    expect(
      trackTable.pageQuery({}, { collectionId: 3, collections: [] }).archived
    ).toBe("include");
    expect(
      trackTable.pageQuery(
        {},
        { collectionId: 3, archived: "only", collections: [] }
      ).archived
    ).toBe("only");
    expect(trackTable.pageQuery({}).archived).toBeUndefined();
  });

  it("carries archived and collection scope params into select-all-matching selections", () => {
    expect(scopeOf({ archived: "only", collections: [] })).toEqual({
      archived: "only",
    });
    expect(scopeOf({ collectionId: 3, collections: [] })).toEqual({
      archived: "include",
      collection: "3",
    });
    expect(scopeOf()).toEqual({});
  });
});

describe("trackTableActions", () => {
  it("offers a way out of the collection only in a collection's own table", () => {
    const ids = (collectionId?: number) =>
      trackTableActions(7, [live], router as never, collectionId).map(
        (a) => a.id
      );
    expect(ids()).not.toContain("remove-from-collection");
    expect(ids(3)).toContain("remove-from-collection");
  });

  it("gates Archive to live rows and Unarchive to archived rows", () => {
    expect(action("archive").offered(live)).toBe(true);
    expect(action("archive").offered(archived)).toBe(false);
    expect(action("unarchive").offered(archived)).toBe(true);
    expect(action("unarchive").offered(live)).toBe(false);
  });

  it("passes the row title only on a single-row run, never on multi-row or select-all", async () => {
    await action("archive").run({ ids: [1] });
    await action("archive").run({ ids: [1, 2] });
    await action("archive").run({ all: true });

    expect(archiveTracks.mock.calls[0]?.[0].title).toBe("Live one");
    expect(archiveTracks.mock.calls[1]?.[0].title).toBeUndefined();
    expect(archiveTracks.mock.calls[2]?.[0].title).toBeUndefined();
  });
});

describe("track columns in an export", () => {
  const exported = (id: string, row: Partial<ListTrack>) =>
    trackColumns(7, [], undefined, mock(), mock())
      .find((column) => column.id === id)
      ?.meta?.exportText?.(row);

  it("name what the row shows, not the rank or count it sorts by", () => {
    expect(
      exported("status", { status: { name: "Mixing" } } as ListTrack)
    ).toBe("Mixing");
    expect(exported("status", { status: null })).toBe("");
    expect(
      exported("collections", {
        collections: [{ title: "EP" }, { title: "Live" }],
      } as ListTrack)
    ).toBe("EP, Live");
    expect(
      exported("labels", { labels: [{ name: "vocal" }] } as ListTrack)
    ).toBe("vocal");
    expect(
      exported("relations", {
        relations: [
          {
            direction: "from",
            relationType: { name: "Remix" },
            otherTrack: { title: "Low Tide" },
          },
        ],
      } as ListTrack)
    ).toBe("Remix of Low Tide");
  });
});

describe("a track's card on its collection's own page", () => {
  const shown = (row: Partial<ListTrack>) =>
    cardFieldsFrom(
      trackTable.toPeekRow({
        ...live,
        openComments: 0,
        collections: [{ id: 3, title: "Longshore", image: null }],
        ...row,
      } as ListTrack),
      COLLECTION_TRACK_CARD_FIELDS
    ).map((field) => field.id);

  it("shows the length, the version and the open comments, not the collection", () => {
    expect(
      shown({ durationMs: 221_000, primaryVersion: 3, openComments: 2 })
    ).toEqual(["duration", "version", "openComments"]);
  });

  it("leaves out what the track does not have", () => {
    expect(shown({ durationMs: null, primaryVersion: null })).toEqual([]);
  });
});
