import { describe, expect, it, mock } from "bun:test";

mock.module("@/lib/browser-api", () => ({
  browserApi: {
    GET: mock(),
    POST: mock(),
    PATCH: mock(),
    PUT: mock(),
    DELETE: mock(),
  },
}));

const {
  collectionTracksChanged,
  linkTracksToCollection,
  moveEntity,
  patchEntityField,
} = await import("./mutations");

describe("entity mutation invalidation contracts", () => {
  it("patchEntityField invalidates the route only for statusId edits on status-bearing kinds", () => {
    expect(patchEntityField("track", 1, "statusId", 2).invalidates).toEqual([
      "route",
    ]);
    expect(
      patchEntityField("collection", 1, "statusId", 2).invalidates
    ).toEqual(["route"]);
    expect(patchEntityField("session", 1, "statusId", 2).invalidates).toEqual(
      []
    );
    expect(patchEntityField("track", 1, "title", "New").invalidates).toEqual(
      []
    );
  });

  it("declares collection-tracks invalidation on collection track links and leaves moveEntity uninvalidated", () => {
    expect(linkTracksToCollection(1, [2, 3]).invalidates).toEqual([
      "route",
      "collection-tracks",
    ]);
    expect(collectionTracksChanged().invalidates).toEqual([
      "collection-tracks",
    ]);
    expect(moveEntity("track", 1, 2).invalidates).toEqual([]);
  });
});
