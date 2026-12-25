import type { ListCollection } from "@workspace/api/api";
import { describe, expect, it, mock } from "bun:test";

mock.module("server-only", () => ({}));
const archiveCollections = mock();
const unarchiveCollections = mock();
mock.module("@/entities/collection/archive", () => ({
  archiveCollections,
  unarchiveCollections,
}));

const { COLLECTION_CARD_FIELDS, collectionTable, collectionTableActions } =
  await import("./table");
const { selectionScopeOf } = await import("@/entities/api");

describe("archiving collections from their table", () => {
  const live = { id: 1, title: "Live EP", archivedAt: null } as ListCollection;
  const shelved = {
    id: 2,
    title: "Shelved EP",
    archivedAt: "2026-09-01T00:00:00.000Z",
  } as ListCollection;

  it("offers Archive on a live row and Unarchive on an archived one, naming a single row", () => {
    const router = { refresh: mock() };
    const actions = collectionTableActions(7, [live, shelved], router);
    const offered = (row: ListCollection) =>
      actions.filter((a) => a.offered?.(row)).map((a) => a.id);
    expect(offered(live)).toEqual(["duplicate", "archive"]);
    expect(offered(shelved)).toEqual(["duplicate", "unarchive"]);

    void actions[1]!.run({ ids: [1] });
    expect(archiveCollections).toHaveBeenCalledWith({
      projectId: 7,
      selection: { ids: [1] },
      title: "Live EP",
      router,
    });
    void actions[2]!.run({ ids: [1, 2] });
    expect(unarchiveCollections.mock.calls[0]![0].title).toBeUndefined();
  });

  it("keeps the archived page scope in later pages and in select-all", () => {
    const query = collectionTable.pageQuery({}, { archived: "only" });
    expect(query.archived).toBe("only");
    expect(selectionScopeOf(query)).toEqual({ archived: "only" });
    expect(collectionTable.pageQuery({}).archived).toBeUndefined();
  });
});

describe("collectionTable mobile cards", () => {
  it("does not duplicate track count in COLLECTION_CARD_FIELDS alongside toPeekRow().subtitle", () => {
    const row = {
      id: 1,
      title: "Demo EP",
      image: null,
      releaseDate: null,
      upc: null,
      priority: { id: 1, name: "Normal", rank: 1, colour: null },
      status: null,
      tracks: Array.from({ length: 7 }, (_, i) => ({
        id: i + 1,
        title: `Track ${i + 1}`,
      })),
      labels: [],
    } as unknown as ListCollection;

    const peek = collectionTable.toPeekRow(row);
    expect(peek.subtitle).toBe("7 tracks");
    expect(COLLECTION_CARD_FIELDS).not.toContain("tracks");
    expect(COLLECTION_CARD_FIELDS).toEqual(["releaseDate"]);
  });
});
