import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, mock } from "bun:test";

import type { Mutation } from "@/lib/mutation";

const PATCH = mock();
const POST = mock();
const DELETE = mock();
mock.module("@/lib/browser-api", () => ({
  browserApi: { PATCH, POST, DELETE },
}));
const refreshes = mock();
mock.module("@/hooks/use-mutate", () => ({
  useMutate: () => async (mutation: Mutation<unknown>) => {
    const result = await mutation.run();
    refreshes(mutation.invalidates);
    return result;
  },
}));

const { useEntityMutations } = await import("./use-entity-mutations");

const answer = (data: unknown) => ({ data, response: new Response() });

beforeEach(() => {
  PATCH.mockReset();
  POST.mockReset();
  DELETE.mockReset();
  refreshes.mockClear();
});

describe("useEntityMutations", () => {
  it("undoes a bulk patch by writing back what the server says was there, refreshing once", async () => {
    PATCH.mockResolvedValueOnce(
      answer({
        updated: 3,
        undo: [
          {
            ids: [1, 2],
            patch: { statusId: 4 },
            expected: { statusId: 7 },
          },
          {
            ids: [3],
            patch: { statusId: null },
            expected: { statusId: 7 },
          },
        ],
      })
    );
    const { result } = renderHook(() => useEntityMutations("track", 9));
    const written = await result.current.onBulkPatch(
      { ids: [1, 2, 3] },
      { statusId: 7 }
    );
    expect(written).toMatchObject({ ok: true, count: 3 });

    PATCH.mockClear();
    refreshes.mockClear();
    PATCH.mockImplementation(async (_path, { body }) =>
      answer({ updated: body.selection.ids.length, undo: [] })
    );
    const undone = await written.undo!();
    expect(undone).toEqual({ ok: true, message: "Put 3 tracks back" });
    expect(PATCH.mock.calls.map(([, options]) => options.body)).toEqual([
      {
        projectId: 9,
        selection: { ids: [1, 2] },
        patch: { statusId: 4 },
        expected: { statusId: 7 },
      },
      {
        projectId: 9,
        selection: { ids: [3] },
        patch: { statusId: null },
        expected: { statusId: 7 },
      },
    ]);
    expect(refreshes).toHaveBeenCalledTimes(1);
  });

  it("says how many rows an undo left alone because they changed since", async () => {
    const undoAnsweredWith = async (updated: number) => {
      PATCH.mockResolvedValueOnce(
        answer({
          updated: 3,
          undo: [
            {
              ids: [1, 2, 3],
              patch: { statusId: 4 },
              expected: { statusId: 7 },
            },
          ],
        })
      );
      const { result } = renderHook(() => useEntityMutations("track", 9));
      const { undo } = await result.current.onBulkPatch(
        { ids: [1, 2, 3] },
        { statusId: 7 }
      );
      PATCH.mockResolvedValueOnce(answer({ updated, undo: [] }));
      return undo!();
    };

    expect(await undoAnsweredWith(2)).toEqual({
      ok: true,
      message: "Put 2 tracks back. 1 track changed since, so left alone",
    });
    expect(await undoAnsweredWith(0)).toEqual({
      ok: false,
      message: "Nothing put back: 3 tracks changed since, so left alone",
    });
  });

  it("undoes a bulk delete by restoring exactly the rows it took, in as many requests as that needs", async () => {
    const ids = Array.from({ length: 1500 }, (_, i) => i + 1);
    DELETE.mockResolvedValueOnce(answer({ deleted: ids.length, ids }));
    POST.mockImplementation(async (_path, { body }) =>
      answer({
        restored: body.items,
        lost: { collections: 1, sessions: 0, lyrics: 0 },
      })
    );
    const { result } = renderHook(() => useEntityMutations("track", 9));
    const deleted = await result.current.onBulkDelete({ all: true });
    expect(deleted).toMatchObject({ ok: true, deleted: 1500 });

    refreshes.mockClear();
    expect(await deleted.undo!()).toEqual({
      ok: true,
      message:
        "Restored 1500 tracks. Could not put back 2 collection places: gone or changed since",
    });
    expect(POST.mock.calls.map(([, { body }]) => body.items.length)).toEqual([
      1000, 500,
    ]);
    expect(refreshes).toHaveBeenCalledTimes(1);
  });

  it("offers no undo for a session, which is deleted for good", async () => {
    DELETE.mockResolvedValue({ response: new Response(null, { status: 204 }) });
    const { result } = renderHook(() => useEntityMutations("session", 9));
    expect(await result.current.onRowDelete(4, "Halogen")).toEqual({
      ok: true,
      undo: undefined,
    });
  });

  it("offers no undo for a change that changed nothing", async () => {
    PATCH.mockResolvedValue(answer({ updated: 2, undo: [] }));
    const { result } = renderHook(() => useEntityMutations("track", 9));
    const written = await result.current.onBulkSetLabels(
      { ids: [1, 2] },
      { add: [5], remove: [] }
    );
    expect(written.undo).toBeUndefined();
  });
});
