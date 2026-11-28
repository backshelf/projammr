import { beforeEach, describe, expect, it, mock } from "bun:test";

type Call = { path: string; init: { body: unknown } };
type Answer = { ids: number[]; sessionCount: number };

const calls: Call[] = [];
let answers: Array<Answer | "fail"> = [];

const post = (path: string, init: { body: unknown }) => {
  calls.push({ path, init });
  const answer = answers.shift() ?? { ids: [], sessionCount: 0 };
  if (answer === "fail") {
    return Promise.resolve({
      error: { error: "Nope" },
      response: new Response(JSON.stringify({ error: "Nope" }), {
        status: 500,
      }),
    });
  }
  return Promise.resolve({
    data: answer,
    response: new Response(JSON.stringify(answer), { status: 200 }),
  });
};

mock.module("@/lib/browser-api", () => ({ browserApi: { POST: post } }));

const { archiveTracks, unarchiveTracks } = await import("./archive");

const refresh = mock(() => {});
const base = {
  projectId: 7,
  selection: { ids: [1, 2, 3] },
  router: { refresh },
};

beforeEach(() => {
  calls.length = 0;
  answers = [];
  refresh.mockClear();
});

describe("archiveTracks and unarchiveTracks", () => {
  it("undoes archive with exactly the server-answered ids and refreshes on both transitions", async () => {
    answers = [
      { ids: [2, 3], sessionCount: 4 },
      { ids: [2, 3], sessionCount: 4 },
    ];
    const result = await archiveTracks({ ...base, title: "Demo" });
    if (!result.ok || !result.undo) throw new Error("expected an undo");

    expect(calls[0]).toEqual({
      path: "/api/tracks/bulk/archive",
      init: { body: { projectId: 7, selection: { ids: [1, 2, 3] } } },
    });

    const undone = await result.undo();
    expect(calls[1]).toEqual({
      path: "/api/tracks/bulk/unarchive",
      init: { body: { projectId: 7, selection: { ids: [2, 3] } } },
    });
    expect(undone.ok).toBe(true);
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it("undoes unarchive by re-archiving the exact answered ids", async () => {
    answers = [
      { ids: [3], sessionCount: 0 },
      { ids: [3], sessionCount: 2 },
    ];
    const result = await unarchiveTracks({ ...base, title: "Demo" });
    if (!result.ok || !result.undo) throw new Error("expected an undo");

    const undone = await result.undo();
    expect(calls[1]).toEqual({
      path: "/api/tracks/bulk/archive",
      init: { body: { projectId: 7, selection: { ids: [3] } } },
    });
    expect(undone.ok && undone.message).toBe(
      "Archived Demo and its 2 sessions"
    );
  });

  it("offers no undo when nothing changed", async () => {
    answers = [
      { ids: [], sessionCount: 0 },
      { ids: [], sessionCount: 0 },
    ];
    expect(await archiveTracks(base)).toEqual({
      ok: true,
      message: "No tracks to archive",
    });
    expect(await unarchiveTracks(base)).toEqual({
      ok: true,
      message: "No tracks to unarchive",
    });
  });

  it("reports failure without refreshing the route", async () => {
    answers = ["fail"];
    const result = await archiveTracks(base);
    expect(result).toEqual({ ok: false, message: "Nope" });
    expect(refresh).not.toHaveBeenCalled();
  });
});
