import { describe, expect, it, mock } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { ENTITY_API } from "@/entities/api";
import { isActionError } from "@workspace/api/lib/action-result";
import type { ApiClient } from "@workspace/api/lib/authed-client";

type Call = { path: string; init: unknown };
type CannedResult = { data?: unknown; error?: unknown; response: Response };

const ok = (data: unknown = { ok: true }): CannedResult => ({
  data,
  response: new Response(JSON.stringify(data), {
    status: 200,
    headers: { "content-type": "application/json" },
  }),
});

const failure = (status: number, error: string): CannedResult => ({
  error: { error },
  response: new Response(JSON.stringify({ error }), {
    status,
    headers: { "content-type": "application/json" },
  }),
});

function fakeApi(result: CannedResult): { api: ApiClient; calls: Call[] } {
  const calls: Call[] = [];
  const method = (path: string, init: unknown) => {
    calls.push({ path, init });
    return Promise.resolve(result);
  };
  const api = {
    GET: mock(method),
    POST: mock(method),
    PATCH: mock(method),
    PUT: mock(method),
    DELETE: mock(method),
  } as unknown as ApiClient;
  return { api, calls };
}

describe("ENTITY_API", () => {
  it("treats empty 204 delete responses as success across all entity kinds", async () => {
    for (const kind of ["project", "collection", "track", "session"] as const) {
      const { api } = fakeApi({
        response: new Response(null, { status: 204 }),
      });
      expect(await ENTITY_API[kind].remove(api, 5)).toEqual({ ok: true });
    }
  });

  it("propagates priorityFallbacks on single and bulk moves", async () => {
    const fellBack = [{ from: "High", to: "None", count: 3 }];
    const { api: singleApi } = fakeApi(
      ok({ id: 1, title: "Moved", priorityFallbacks: fellBack })
    );
    const moved = await ENTITY_API.track.move(singleApi, 1, 2);
    expect(isActionError(moved)).toBe(false);
    if (!isActionError(moved))
      expect(moved.priorityFallbacks).toEqual(fellBack);

    const { api: bulkApi } = fakeApi(
      ok({ moved: 4, droppedFields: [], priorityFallbacks: fellBack })
    );
    expect(
      await ENTITY_API.track.bulkMove(bulkApi, 1, { ids: [1] }, 2)
    ).toEqual({
      moved: 4,
      droppedFields: [],
      priorityFallbacks: fellBack,
    });
  });

  it("carries failure status on ActionError and maps 403 on move to the both-projects message", async () => {
    const { api: badReq } = fakeApi(failure(400, "Bad request"));
    const patchResult = await ENTITY_API.track.patch(badReq, 1, {});
    expect(isActionError(patchResult) && patchResult.status).toBe(400);

    const { api: forbidden } = fakeApi(failure(403, "Forbidden"));
    const moveResult = await ENTITY_API.track.move(forbidden, 1, 2);
    expect(isActionError(moveResult) && moveResult.error).toBe(
      "You need edit access in both projects to move this"
    );
  });

  it("enforces OpenAPI request body types without `as never` or untyped RawClient escapes", () => {
    const dir = import.meta.dirname;
    for (const rel of [
      "table-api.ts",
      "project/api.ts",
      "collection/api.ts",
      "track/api.ts",
      "session/api.ts",
    ]) {
      const source = readFileSync(path.join(dir, rel), "utf8");
      expect(source, rel).not.toContain("as never");
      expect(source, rel).not.toContain("RawClient");
    }

    // Compile-time checks: intentional unknown fields in entity patch/bulk bodies
    // must be rejected by `bun run typecheck`.
    const check = (api: ApiClient) => {
      // @ts-expect-error unknown field on track patch must fail typecheck
      void ENTITY_API.track.patch(api, 1, { renamedBogusField: "x" });
      void ENTITY_API.track.bulkPatch(
        api,
        1,
        { ids: [1] },
        // @ts-expect-error unknown field on track bulkPatch must fail typecheck
        { renamedBogusField: "x" }
      );
      // @ts-expect-error unknown field on session patch must fail typecheck
      void ENTITY_API.session.patch(api, 1, { renamedBogusField: "x" });
      // @ts-expect-error unknown field on project patch must fail typecheck
      void ENTITY_API.project.patch(api, 1, { renamedBogusField: "x" });
    };
    expect(typeof check).toBe("function");
  });
});
