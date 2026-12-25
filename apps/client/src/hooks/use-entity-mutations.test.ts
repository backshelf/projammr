import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, mock } from "bun:test";

import type { Mutation } from "@/lib/mutation";

const PATCH = mock();
mock.module("@/lib/browser-api", () => ({ browserApi: { PATCH } }));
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
  refreshes.mockClear();
});

describe("useEntityMutations", () => {
  it("undoes a bulk patch by writing back what the server says was there, refreshing once", async () => {
    PATCH.mockResolvedValueOnce(
      answer({
        updated: 3,
        undo: [
          { ids: [1, 2], patch: { statusId: 4 } },
          { ids: [3], patch: { statusId: null } },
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
    PATCH.mockResolvedValue(answer({ updated: 1, undo: [] }));
    const undone = await written.undo!();
    expect(undone).toEqual({ ok: true, message: "Put 3 tracks back" });
    expect(PATCH.mock.calls.map(([, options]) => options.body)).toEqual([
      { projectId: 9, selection: { ids: [1, 2] }, patch: { statusId: 4 } },
      { projectId: 9, selection: { ids: [3] }, patch: { statusId: null } },
    ]);
    expect(refreshes).toHaveBeenCalledTimes(1);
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
