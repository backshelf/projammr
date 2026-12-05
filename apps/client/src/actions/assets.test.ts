import { beforeEach, describe, expect, it, mock } from "bun:test";

const postMock = mock(async () => ({
  data: { id: 9, name: "file.wav" },
  response: new Response(null, { status: 200 }),
}));

mock.module("server-only", () => ({}));
mock.module("next/cache", () => ({ refresh: mock() }));
mock.module("@/lib/server-api", () => ({
  serverApi: { POST: postMock, GET: mock(), DELETE: mock() },
}));
mock.module("@/actions/tracks", () => ({
  getTrack: mock(async () => ({ error: "nope", status: 404 })),
}));
mock.module("@/actions/collections", () => ({
  getCollection: mock(async () => ({ error: "nope", status: 404 })),
}));
mock.module("@/actions/sessions", () => ({
  getSession: mock(async () => ({ error: "nope", status: 404 })),
}));
mock.module("@/actions/projects", () => ({
  getProject: mock(async () => ({ error: "nope", status: 404 })),
}));

const { attachAssetTo } = await import("./assets");
const { getMusicPlayerMetadata } = await import("./player-metadata");

beforeEach(() => {
  postMock.mockClear();
});

describe("attachAssetTo", () => {
  it("rejects untrusted parentKind path traversal and prototype keys without calling serverApi.POST", async () => {
    for (const badKind of [
      "../users",
      "project/../admin",
      "toString",
      "__proto__",
      "constructor",
      "",
    ]) {
      const result = await attachAssetTo(1, badKind as unknown as "project", 1);
      expect("error" in result).toBe(true);
    }
    expect(postMock).not.toHaveBeenCalled();
  });

  it("rejects non-positive or non-integer parentId and assetId", async () => {
    for (const [assetId, parentId] of [
      [0, 1],
      [-5, 1],
      [1.5, 1],
      [1, 0],
      [1, -2],
      [1, Number.NaN],
    ] as const) {
      const result = await attachAssetTo(assetId, "track", parentId);
      expect("error" in result).toBe(true);
    }
    expect(postMock).not.toHaveBeenCalled();
  });

  it("posts to the exact allow-listed route for valid targets", async () => {
    const result = await attachAssetTo(9, "track", 42);
    expect("error" in result).toBe(false);
    expect(postMock).toHaveBeenCalledWith("/api/tracks/{id}/attachments", {
      params: { path: { id: "42" } },
      body: { assetId: 9 },
    });
  });
});

describe("getMusicPlayerMetadata", () => {
  it("rejects prototype keys and unknown ownerType values safely", async () => {
    for (const badType of ["toString", "constructor", "__proto__", "unknown"]) {
      const result = await getMusicPlayerMetadata({
        ownerType: badType as unknown as "track",
        ownerId: 1,
      });
      expect(result).toBeUndefined();
    }
  });
});
