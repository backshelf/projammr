import { isActionError } from "@workspace/api/lib/action-result";
import { beforeEach, describe, expect, it, mock } from "bun:test";

type Call = { method: string; path: string; body?: unknown };
const calls: Call[] = [];
let summaries: { id: number }[] = [];

const answer = (method: string, data: unknown) =>
  mock(async (path: string, init: { body?: unknown }) => {
    calls.push({ method, path, body: init.body });
    return {
      data: typeof data === "function" ? data() : data,
      response: new Response("{}", { status: 200 }),
    };
  });

mock.module("@/lib/browser-api", () => ({
  browserApi: {
    GET: answer("GET", () => summaries),
    PUT: answer("PUT", { count: 4 }),
    DELETE: answer("DELETE", {
      removed: [{ trackId: 2 }],
      previousOrder: [1, 2, 3],
    }),
  },
}));

const { moveTrackInCollection, removeTracksFromCollection } =
  await import("./membership");
const { applyMutation } = await import("@/lib/mutation");

const router = { refresh: mock(() => {}) };

beforeEach(() => {
  calls.length = 0;
  router.refresh.mockClear();
});

describe("moveTrackInCollection", () => {
  it("sends every track in the collection, not just the pair that moved", async () => {
    summaries = [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }];

    await applyMutation(moveTrackInCollection(9, 2, 3), router);

    expect(calls.at(-1)).toEqual({
      method: "PUT",
      path: "/api/collections/{id}/tracks/order",
      body: { trackIds: [1, 3, 2, 4] },
    });
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it("writes nothing when the track has left the collection", async () => {
    summaries = [{ id: 1 }];

    const result = await applyMutation(moveTrackInCollection(9, 2, 1), router);

    expect(isActionError(result)).toBe(true);
    expect(calls.map((call) => call.method)).toEqual(["GET"]);
  });
});

describe("removeTracksFromCollection", () => {
  it("names the track it removed, and its Undo restores the previous order", async () => {
    const result = await removeTracksFromCollection({
      collectionId: 9,
      trackIds: [2],
      title: "Demo",
      router,
    });
    if (!result.ok || !result.undo) throw new Error("expected an undo");
    expect(result.message).toBe("Removed Demo from the collection");
    expect(calls[0]).toEqual({
      method: "DELETE",
      path: "/api/collections/{id}/tracks/bulk",
      body: { trackIds: [2] },
    });

    const undone = await result.undo();
    expect(undone.ok).toBe(true);
    expect(calls[1]?.body).toEqual({ trackIds: [1, 2, 3] });
  });
});
