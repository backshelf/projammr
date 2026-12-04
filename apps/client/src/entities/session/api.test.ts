import { describe, expect, it, mock } from "bun:test";
import {
  assignSession,
  pageQueryOf,
  unassignSession,
} from "@/entities/session/api";
import { parseTableQuery, type TableSearchParams } from "@/lib/table-params";
import type { ApiClient } from "@workspace/api/lib/authed-client";

const FULL_VIEW: TableSearchParams = {
  q: "loud",
  sort: "title.asc",
  group: "status",
  priority: "14",
  daw: "ableton",
  track: 2,
};

describe("session pageQueryOf", () => {
  it("overrides the URL track filter and includes archived sessions when scoped to a track", () => {
    const scoped = pageQueryOf(FULL_VIEW, {
      trackId: 9,
      tracks: [],
      daws: [],
      machines: [],
    });
    expect(scoped.track).toBe(9);
    expect(scoped.archived).toBe("include");

    const unscoped = pageQueryOf(FULL_VIEW);
    expect(unscoped.track).toBe(2);
    expect(unscoped.archived).toBeUndefined();
  });

  it("drops malformed DAW ids and invalid inDit values that the server would refuse", () => {
    expect(
      pageQueryOf({ ...FULL_VIEW, daw: "Ableton Live" }).daw
    ).toBeUndefined();
    expect(
      pageQueryOf(parseTableQuery({ inDit: "maybe" })).inDit
    ).toBeUndefined();
    expect(pageQueryOf({ inDit: "false" }).inDit).toBe("false");
  });
});

describe("assignSession and unassignSession", () => {
  it("posts link and create payloads to /api/sessions/{id}/assign", async () => {
    const calls: [string, unknown][] = [];
    const post = mock(async (path: string, init: unknown) => {
      calls.push([path, init]);
      return {
        data: {
          session: { id: 50, trackId: 9, main: true },
          track: { id: 9, title: "Demo" },
          createdTrack: true,
        },
        response: new Response(null, { status: 200 }),
      };
    });
    const api = { POST: post } as unknown as ApiClient;

    const created = await assignSession(api, 50, {
      createTrack: { title: "Demo" },
    });
    expect("error" in created).toBe(false);
    expect(calls[0]).toEqual([
      "/api/sessions/{id}/assign",
      {
        params: { path: { id: "50" } },
        body: { createTrack: { title: "Demo" } },
      },
    ]);

    await assignSession(api, 50, { trackId: 4 });
    expect(calls[1]).toEqual([
      "/api/sessions/{id}/assign",
      {
        params: { path: { id: "50" } },
        body: { trackId: 4 },
      },
    ]);
  });

  it("posts empty or revertCreatedTrackId payloads to /api/sessions/{id}/unassign", async () => {
    const calls: [string, unknown][] = [];
    const post = mock(async (path: string, init: unknown) => {
      calls.push([path, init]);
      return {
        data: {
          session: { id: 50, trackId: null, main: false },
          trackRemoved: false,
        },
        response: new Response(null, { status: 200 }),
      };
    });
    const api = { POST: post } as unknown as ApiClient;

    await unassignSession(api, 50);
    expect(calls[0]).toEqual([
      "/api/sessions/{id}/unassign",
      {
        params: { path: { id: "50" } },
        body: {},
      },
    ]);

    const reverted = await unassignSession(api, 50, {
      revertCreatedTrackId: 99,
    });
    expect("error" in reverted).toBe(false);
    expect(calls[1]).toEqual([
      "/api/sessions/{id}/unassign",
      {
        params: { path: { id: "50" } },
        body: { revertCreatedTrackId: 99 },
      },
    ]);
  });
});
