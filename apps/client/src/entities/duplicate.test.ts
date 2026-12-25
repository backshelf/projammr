import { beforeEach, describe, expect, it, mock } from "bun:test";

type Call = { method: string; path: string; body: unknown };
const calls: Call[] = [];
const answer =
  (method: string) =>
  async (path: string, init: { body: unknown }): Promise<unknown> => {
    calls.push({ method, path, body: init.body });
    return {
      data: { ids: [8, 9], added: 2, deleted: 2 },
      response: new Response(null, { status: 200 }),
    };
  };
mock.module("@/lib/browser-api", () => ({
  browserApi: { POST: answer("POST"), DELETE: answer("DELETE") },
}));

const { duplicateRows } = await import("./duplicate");

const input = {
  projectId: 7,
  selection: { ids: [1, 2] },
  router: { refresh: mock() },
};

beforeEach(() => {
  calls.length = 0;
});

describe("duplicateRows", () => {
  it("copies the selection, and its Undo deletes exactly the copies", async () => {
    const result = await duplicateRows("track", input);
    expect(result).toMatchObject({ ok: true, message: "Duplicated 2 tracks" });
    expect(calls).toHaveLength(1);

    if (!result.ok || !result.undo) throw new Error("expected an undo");
    expect((await result.undo()).ok).toBe(true);
    expect(JSON.stringify(calls[1]!.body)).toContain('"ids":[8,9]');
    expect(calls[1]!.path).toContain("/api/tracks/bulk");
  });

  it("puts copies made in a collection's table at the end of that collection", async () => {
    await duplicateRows("track", { ...input, collectionId: 3 });
    expect(calls[1]).toEqual({
      method: "POST",
      path: "/api/collections/{id}/tracks/bulk",
      body: { trackIds: [8, 9] },
    });
  });
});
