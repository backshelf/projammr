import { eq } from "drizzle-orm";
import { describe, expect, it } from "bun:test";
import { db } from "../db/index.js";
import { noteVersions } from "../db/schema/notes.js";
import { setupSuite } from "../test/fixtures.js";

const suite = setupSuite("Notes");
const { owner, request, mkTrack, requireProject } = suite;

const paragraph = (text: string) => ({
  type: "paragraph",
  content: text === "" ? [] : [{ type: "text", text }],
});
const heading = (text: string) => ({
  type: "heading",
  content: [{ type: "text", text }],
});
const doc = (...lines: string[]) => lines.map(paragraph);

type Writer = "owner" | "editor" | "viewer";

async function createNote(caller: Writer, body: unknown[], trackId?: number) {
  const payload: Record<string, unknown> = { body };
  if (trackId != null) payload.trackId = trackId;
  const res = await request(caller, "/notes", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  expect(res.status).toBe(201);
  return res.json();
}

async function trackActivity(trackId: number) {
  const res = await request(
    "owner",
    `/projects/${suite.projectId}/activity?entityType=track&entityId=${trackId}`
  );
  expect(res.status).toBe(200);
  return res.json();
}

describe("notes routes", () => {
  it("rejects an anonymous caller on every route", async () => {
    const cases: [string, string, RequestInit?][] = [
      ["GET", "/notes"],
      ["POST", "/notes", { body: JSON.stringify({ body: doc("x") }) }],
      ["GET", "/notes/search?q=x"],
      ["GET", "/notes/1"],
      ["GET", "/notes/1/text"],
      ["GET", "/notes/1/versions"],
      ["GET", "/notes/1/versions/1"],
      ["POST", "/notes/1/versions/1/restore"],
      ["PATCH", "/notes/1", { body: JSON.stringify({ version: 1 }) }],
      ["POST", "/notes/1/link", { body: JSON.stringify({ trackId: 1 }) }],
      ["POST", "/notes/1/unlink"],
      ["DELETE", "/notes/1"],
    ];

    for (const [method, path, init] of cases) {
      const res = await request("anonymous", path, { method, ...init });
      expect(res.status, `${method} ${path}`).toBe(401);
    }
  });

  it("supports private note CRUD, plain-text export, and hides unlinked notes from non-authors", async () => {
    expect(
      (
        await request("owner", "/notes", {
          method: "POST",
          body: JSON.stringify({}),
        })
      ).status
    ).toBe(400);

    const note = await createNote("owner", [
      heading("Verse One"),
      ...doc("second line"),
    ]);
    expect(note.title).toBe("Verse One");
    expect(note.track).toBeNull();
    expect(note.can).toEqual({ write: true, unlink: false, delete: true });

    const list = (await (await request("owner", "/notes")).json()) as {
      id: number;
    }[];
    expect(list.map((n) => n.id)).toContain(note.id);

    expect((await request("outsider", `/notes/${note.id}`)).status).toBe(404);
    expect((await request("outsider", `/notes/${note.id}/text`)).status).toBe(
      404
    );

    const textRes = await request("owner", `/notes/${note.id}/text`);
    expect(textRes.status).toBe(200);
    expect((await textRes.json()).text).toBe("Verse One\nsecond line");

    const saved = await request("owner", `/notes/${note.id}`, {
      method: "PATCH",
      body: JSON.stringify({ version: note.version, body: doc("Final") }),
    });
    expect(saved.status).toBe(200);
    expect((await saved.json()).title).toBe("Final");

    expect(
      (await request("owner", `/notes/${note.id}`, { method: "DELETE" })).status
    ).toBe(204);
    expect((await request("owner", `/notes/${note.id}`)).status).toBe(404);
  });

  it("searches the whole of the caller's own notes and answers the line that matches", async () => {
    const trackId = await mkTrack("Lyrics Search");
    const note = await createNote(
      "owner",
      doc("Verse", "first", "second", "under my Umbrella tonight"),
      trackId
    );
    const find = async (caller: Writer, q: string) => {
      const res = await request(
        caller,
        `/notes/search?q=${encodeURIComponent(q)}`
      );
      expect(res.status).toBe(200);
      return res.json();
    };

    expect(await find("owner", "umbrella")).toEqual([
      { id: note.id, line: "under my Umbrella tonight" },
    ]);
    // Words on different lines still name the note.
    expect(await find("owner", "umbrella verse")).toEqual([
      { id: note.id, line: "Verse" },
    ]);
    expect(await find("owner", "")).toEqual([]);
    expect(await find("editor", "umbrella")).toEqual([]);

    // A linked note is the track's lyrics, for everyone who can read the track.
    const search = await request(
      "viewer",
      `/projects/${suite.projectId}/search?q=umbrella+tonight`
    );
    expect(await search.json()).toMatchObject([
      {
        type: "track",
        id: trackId,
        matchedField: "lyrics",
        snippet: "under my Umbrella tonight",
      },
    ]);
  });

  it("answers 409 for a stale optimistic-lock version without overwriting", async () => {
    const note = await createNote("owner", doc("Original"));
    await request("owner", `/notes/${note.id}`, {
      method: "PATCH",
      body: JSON.stringify({ version: note.version, body: doc("Winner") }),
    });

    const stale = await request("owner", `/notes/${note.id}`, {
      method: "PATCH",
      body: JSON.stringify({ version: note.version, body: doc("Loser") }),
    });
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ error: expect.any(String) });
  });

  it("enforces linked-note role boundaries (viewer read-only, editor write/unlink, author-only link/delete)", async () => {
    requireProject();
    const trackId = await mkTrack("Notebook Roles");
    const elsewhere = await mkTrack("Notebook Elsewhere");
    const note = await createNote("owner", doc("Shared"), trackId);

    // Viewer can read, cannot write.
    expect((await request("viewer", `/notes/${note.id}`)).status).toBe(200);
    expect(
      (
        await request("viewer", `/notes/${note.id}`, {
          method: "PATCH",
          body: JSON.stringify({ version: note.version, body: doc("No") }),
        })
      ).status
    ).toBe(403);

    // Editor can write, cannot link or delete.
    expect(
      (
        await request("editor", `/notes/${note.id}`, {
          method: "PATCH",
          body: JSON.stringify({ version: note.version, body: doc("Editor") }),
        })
      ).status
    ).toBe(200);
    expect(
      (
        await request("editor", `/notes/${note.id}/link`, {
          method: "POST",
          body: JSON.stringify({ trackId: elsewhere }),
        })
      ).status
    ).toBe(403);
    expect(
      (await request("editor", `/notes/${note.id}`, { method: "DELETE" }))
        .status
    ).toBe(403);

    // Editor unlinking someone else's note returns null and loses read access immediately.
    const unlinked = await request("editor", `/notes/${note.id}/unlink`, {
      method: "POST",
    });
    expect(unlinked.status).toBe(200);
    expect(await unlinked.json()).toBeNull();
    expect((await request("editor", `/notes/${note.id}`)).status).toBe(404);
  });

  it("logs link, body edit (without leaking content), and unlink on the track and surfaces the linked note on GET /tracks/:id", async () => {
    requireProject();
    const trackId = await mkTrack("Notebook Activity");
    const note = await createNote("owner", doc("Verse one"));

    const linkRes = await request("owner", `/notes/${note.id}/link`, {
      method: "POST",
      body: JSON.stringify({ trackId }),
    });
    expect(linkRes.status).toBe(200);
    const linked = (await linkRes.json()) as { version: number };

    const linkedTrack = await (
      await request("owner", `/tracks/${trackId}`)
    ).json();
    expect(linkedTrack.note).toMatchObject({
      id: note.id,
      authorId: owner.userId,
      lyricsMode: true,
    });

    const editRes = await request("owner", `/notes/${note.id}`, {
      method: "PATCH",
      body: JSON.stringify({
        version: linked.version,
        body: doc("Secret verse"),
      }),
    });
    expect(editRes.status).toBe(200);

    const unlinkRes = await request("owner", `/notes/${note.id}/unlink`, {
      method: "POST",
    });
    expect(unlinkRes.status).toBe(200);
    expect((await unlinkRes.json()).track).toBeNull();

    const unlinkedTrack = await (
      await request("owner", `/tracks/${trackId}`)
    ).json();
    expect(unlinkedTrack.note).toBeNull();

    const feed = (await trackActivity(trackId)) as {
      changes: { lyrics?: { from?: unknown; to?: unknown } } | null;
    }[];
    expect(
      feed.some(
        (row) =>
          row.changes?.lyrics?.from === null &&
          row.changes?.lyrics?.to === "linked"
      )
    ).toBe(true);
    const edited = feed.find((row) => row.changes?.lyrics?.to === "edited");
    expect(edited).toBeTruthy();
    expect(JSON.stringify(edited!.changes)).not.toContain("Secret verse");
    expect(feed.some((row) => row.changes?.lyrics?.to === null)).toBe(true);
  });
});

describe("a note's earlier versions", () => {
  type Note = { id: number; version: number };
  type Kept = { id: number; title: string; writtenBy: { id: string } | null };

  const save = async (caller: Writer, note: Note, text: string) => {
    const res = await request(caller, `/notes/${note.id}`, {
      method: "PATCH",
      body: JSON.stringify({ version: note.version, body: doc(text) }),
    });
    expect(res.status).toBe(200);
    return (await res.json()) as Note;
  };
  const kept = async (caller: Writer, id: number): Promise<Kept[]> => {
    const res = await request(caller, `/notes/${id}/versions`);
    expect(res.status).toBe(200);
    return res.json();
  };
  const titles = async (caller: Writer, id: number) =>
    (await kept(caller, id)).map((version) => version.title);
  const restore = (
    caller: Writer,
    id: number,
    versionId: number,
    version: number
  ) =>
    request(caller, `/notes/${id}/versions/${versionId}/restore`, {
      method: "POST",
      body: JSON.stringify({ version }),
    });

  it("keeps replaced text, never shows private drafts to the project, and restores", async () => {
    requireProject();
    const trackId = await mkTrack("Version History");
    let note: Note = await createNote("owner", doc("private one"));
    note = await save("owner", note, "private two");
    // The same writer's next save, moments later, keeps nothing more.
    note = await save("owner", note, "private three");
    expect(await titles("owner", note.id)).toEqual(["private one"]);

    const linked = await request("owner", `/notes/${note.id}/link`, {
      method: "POST",
      body: JSON.stringify({ trackId }),
    });
    expect(linked.status).toBe(200);
    note = await linked.json();

    // Another person's text is kept however recent the last one is, but what
    // was written before the link stays the author's.
    note = await save("editor", note, "editor line");
    expect(await titles("editor", note.id)).toEqual([]);
    note = await save("owner", note, "owner line");
    expect(await titles("owner", note.id)).toEqual([
      "editor line",
      "private three",
      "private one",
    ]);
    expect(await titles("editor", note.id)).toEqual(["editor line"]);

    const [editorLine, privateText] = await kept("owner", note.id);
    const asViewer = await request("viewer", `/notes/${note.id}/versions`);
    expect(asViewer.status).toBe(403);
    const asOutsider = await request("outsider", `/notes/${note.id}/versions`);
    expect(asOutsider.status).toBe(404);
    const hidden = `/notes/${note.id}/versions/${privateText!.id}`;
    expect((await request("editor", hidden)).status).toBe(404);
    expect(
      (await restore("editor", note.id, privateText!.id, note.version)).status
    ).toBe(404);

    expect(
      (await restore("editor", note.id, editorLine!.id, note.version - 1))
        .status
    ).toBe(409);
    const restored = await restore(
      "editor",
      note.id,
      editorLine!.id,
      note.version
    );
    expect(restored.status).toBe(200);
    expect((await restored.json()).title).toBe("editor line");
    expect((await titles("editor", note.id))[0]).toBe("owner line");

    // Unlinking re-wraps the note's key, and the earlier texts still open.
    await request("owner", `/notes/${note.id}/unlink`, { method: "POST" });
    const read = await request("owner", hidden);
    expect(read.status).toBe(200);
    expect((await read.json()).body).toEqual(doc("private three"));
  });

  it("holds on to the newest 50", async () => {
    const note: Note = await createNote("owner", doc("oldest kept"));
    await save("owner", note, "current");
    const [first] = await db
      .select()
      .from(noteVersions)
      .where(eq(noteVersions.noteId, note.id));
    const { id: firstId, ...copy } = first!;
    const longAgo = new Date(Date.now() - 3_600_000);
    await db
      .update(noteVersions)
      .set({ keptAt: longAgo })
      .where(eq(noteVersions.id, firstId));
    await db
      .insert(noteVersions)
      .values(
        Array.from({ length: 49 }, () => ({ ...copy, keptAt: longAgo }))
      );

    await save("owner", { id: note.id, version: note.version + 1 }, "next");
    const ids = (await kept("owner", note.id)).map((version) => version.id);
    expect(ids).toHaveLength(50);
    expect(ids).not.toContain(firstId);
  });
});
