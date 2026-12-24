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
  assignSession,
  collectionTracksChanged,
  linkTracksToCollection,
  moveEntity,
  patchEntityField,
  removeTrackSession,
  renameSession,
  setEntityLabels,
  trackSessionsChanged,
  unassignSession,
  unlinkSessionFromTrack,
} = await import("./mutations");

describe("entity mutation invalidation contracts", () => {
  it("patchEntityField invalidates status-rollup only for statusId edits on status-bearing kinds", () => {
    expect(patchEntityField("track", 1, "statusId", 2).invalidates).toEqual([
      "status-rollup",
    ]);
    expect(
      patchEntityField("collection", 1, "statusId", 2).invalidates
    ).toEqual(["status-rollup"]);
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

  it("declares route + track-sessions invalidation on studio session writes and track-sessions only after server actions", () => {
    expect(assignSession(12, { trackId: 4 }).invalidates).toEqual([
      "route",
      "track-sessions",
    ]);
    expect(
      assignSession(12, { createTrack: { title: "Demo" } }).invalidates
    ).toEqual(["route", "track-sessions"]);
    expect(unassignSession(12).invalidates).toEqual([
      "route",
      "track-sessions",
    ]);
    expect(unassignSession(12, 99).invalidates).toEqual([
      "route",
      "track-sessions",
    ]);
    expect(unlinkSessionFromTrack(12).invalidates).toEqual([
      "route",
      "track-sessions",
    ]);
    expect(renameSession(12, "Mix v2").invalidates).toEqual([
      "route",
      "track-sessions",
    ]);
    expect(removeTrackSession(12).invalidates).toEqual([
      "route",
      "track-sessions",
    ]);
    expect(trackSessionsChanged().invalidates).toEqual(["track-sessions"]);
  });

  it("declares route-coalesced invalidation on setEntityLabels", () => {
    expect(
      setEntityLabels("track", 1, { labelIds: [1, 2] }).invalidates
    ).toEqual(["route-coalesced"]);
  });
});
