import { describe, expect, it, spyOn } from "bun:test";
import { eq } from "drizzle-orm";
import { db } from "../../db/index.js";
import * as notesQueries from "../../db/queries/notes.js";
import { activity } from "../../db/schema/activity.js";
import {
  blocksToMarkdown,
  markdownToBlocks,
} from "../../lib/markdown-blocks.js";
import { setupSuite, type Actor as TestActor } from "../../test/fixtures.js";
import { callTool, mintMcpToken } from "../../test/mcp.js";
import type { Actor } from "../actor.js";
import { readNotes, writeLyrics, writeNotes } from "./notes.js";

const suite = setupSuite("MCP notes tools");
const { owner, editor, viewer, outsider } = suite;

function actorFor(userId: string): Actor {
  return {
    id: userId,
    name: "",
    scopes: new Set(["read", "write"]),
    user: {} as Actor["user"],
  };
}

type ToolResult = {
  status: number;
  body: {
    result?: {
      isError?: boolean;
      content?: { type: string; text: string }[];
      structuredContent?: Record<string, unknown>;
    };
    error?: unknown;
  };
};

async function callAsActor(
  who: Pick<TestActor, "cookie">,
  name: string,
  args: Record<string, unknown>
): Promise<ToolResult> {
  const token = await mintMcpToken({ cookie: who.cookie }, ["read", "write"]);
  return (await callTool(token, name, args)) as ToolResult;
}

describe("lyrics tools", () => {
  it("reads null when empty, creates/edits as owner or editor with activity, and refuses viewers/outsiders", async () => {
    suite.requireProject();
    const trackId = await suite.mkTrack("Lyrics flow");

    expect(
      (await callAsActor(owner, "read_lyrics", { trackId })).body.result
        ?.structuredContent
    ).toEqual({ markdown: null });
    expect(
      (await callAsActor(outsider, "read_lyrics", { trackId })).body.result
        ?.isError
    ).toBe(true);

    const created = await callAsActor(owner, "write_lyrics", {
      trackId,
      markdown: "[Verse]\nFirst line",
    });
    expect(created.body.result?.structuredContent).toMatchObject({
      markdown: "[Verse]\nFirst line",
      version: 1,
    });

    const edited = await callAsActor(editor, "write_lyrics", {
      trackId,
      markdown: "Edited by editor",
    });
    expect(edited.body.result?.structuredContent).toMatchObject({
      markdown: "Edited by editor",
    });

    const refused = await callAsActor(viewer, "write_lyrics", {
      trackId,
      markdown: "Should not land",
    });
    expect(refused.body.result?.isError).toBe(true);
    const text = refused.body.result?.content?.[0]?.text ?? "";
    expect(text).toContain("403");
    expect(text).toContain(owner.name);

    const updates = (
      await db.select().from(activity).where(eq(activity.entityId, trackId))
    ).filter((r) => r.entityType === "track" && r.action === "updated");
    expect(updates).toContainEqual(
      expect.objectContaining({
        changes: { lyrics: { from: null, to: "linked" } },
      })
    );
    expect(updates).toContainEqual(
      expect.objectContaining({
        changes: { lyrics: { from: null, to: "edited" } },
      })
    );
  });

  it("keeps every text an assistant replaces, however soon", async () => {
    suite.requireProject();
    const trackId = await suite.mkTrack("Assistant rewrites");
    const actor = actorFor(owner.userId);
    const { noteId } = await writeLyrics(actor, trackId, "First");
    await writeLyrics(actor, trackId, "Second");
    await writeLyrics(actor, trackId, "Third");

    const versions = await notesQueries.listNoteVersions(noteId, owner.userId);
    expect(versions.map((version) => version.title)).toEqual([
      "Second",
      "First",
    ]);
  });

  it("answers 409 and leaves the note unchanged for a stale version", async () => {
    suite.requireProject();
    const trackId = await suite.mkTrack("Stale version");
    const actor = actorFor(owner.userId);
    const created = await writeLyrics(actor, trackId, "Original lyrics");

    const readNote = notesQueries.getNote;
    const getNote = spyOn(notesQueries, "getNote").mockImplementationOnce(
      async (noteId, userId) => {
        const note = await readNote(noteId, userId);
        await notesQueries.saveNote(noteId, userId, note.version, {
          body: markdownToBlocks("Written elsewhere", "lyrics"),
        });
        return note;
      }
    );
    try {
      const stale = writeLyrics(actor, trackId, "Stale writer");
      await expect(stale).rejects.toMatchObject({ status: 409 });
      await expect(stale).rejects.toThrow("changed elsewhere");
    } finally {
      getNote.mockRestore();
    }

    const note = await notesQueries.getNote(created.noteId, owner.userId);
    expect(note.version).toBe(created.version + 1);
    expect(blocksToMarkdown(note.body, "lyrics")).toBe("Written elsewhere");
  });
});

describe("entity notes tools", () => {
  it("writes and appends notes on tracks and project descriptions while preserving non-markdown blocks", async () => {
    suite.requireProject();
    const trackId = await suite.mkTrack("Table keep");
    const tableBlock = {
      id: "table-1",
      type: "table",
      props: {},
      content: { type: "tableContent", rows: [] },
      children: [],
    };
    const module = await import("../../entities/index.js");
    await module.ENTITIES.track.update(trackId, { notes: [tableBlock] });

    const actor = actorFor(owner.userId);
    const before = await readNotes(actor, "track", trackId);
    expect(before.markdown).toContain("keep:table-1");

    const afterWrite = await writeNotes(
      actor,
      "track",
      trackId,
      `${before.markdown}\n\nA new paragraph`
    );
    expect(afterWrite.markdown).toContain("keep:table-1");
    expect(afterWrite.markdown).toContain("A new paragraph");

    const afterAppend = await callAsActor(editor, "append_notes", {
      kind: "track",
      id: trackId,
      markdown: "Added after the table",
    });
    expect(afterAppend.body.result?.isError).toBeUndefined();
    const row = await module.ENTITIES.track.row(trackId);
    expect((row as unknown as { notes: { id: string }[] }).notes[0]?.id).toBe(
      "table-1"
    );

    // Project notes map to the `description` column.
    await writeNotes(actor, "project", suite.projectId, "Initial description");
    const appendedProject = await callAsActor(owner, "append_notes", {
      kind: "project",
      id: suite.projectId,
      markdown: "Appended project note",
    });
    expect(appendedProject.body.result?.isError).toBeUndefined();
    expect(appendedProject.body.result?.structuredContent).toEqual({
      markdown: "Initial description\n\nAppended project note",
    });
  });

  it("refuses viewers and blank markdown on append_notes", async () => {
    suite.requireProject();
    const trackId = await suite.mkTrack("Append guarded");

    const asViewer = await callAsActor(viewer, "append_notes", {
      kind: "track",
      id: trackId,
      markdown: "Should fail",
    });
    expect(asViewer.body.result?.isError).toBe(true);
    expect(asViewer.body.result?.content?.[0]?.text ?? "").toContain("403");

    const blank = await callAsActor(editor, "append_notes", {
      kind: "track",
      id: trackId,
      markdown: "   \n  ",
    });
    expect(blank.body.result?.isError || blank.body.error != null).toBe(true);
  });
});

describe("notebook tools", () => {
  it("isolates private notes per author and answers 404 for someone else's unlinked note", async () => {
    suite.requireProject();
    await callAsActor(owner, "create_note", {
      markdown: "Owner's private note",
    });
    await callAsActor(editor, "create_note", {
      markdown: "Editor's private note",
    });

    const { body } = await callAsActor(owner, "list_notes", {});
    const { notes } = body.result?.structuredContent as {
      notes: { id: number; title: string }[];
    };
    const ownNote = notes.find((n) => n.title.includes("Owner's private note"));
    expect(ownNote).toBeDefined();
    expect(notes.some((n) => n.title.includes("Editor's private note"))).toBe(
      false
    );

    const foreignRead = await callAsActor(outsider, "read_note", {
      noteId: ownNote!.id,
    });
    expect(foreignRead.body.result?.isError).toBe(true);
    expect(foreignRead.body.result?.content?.[0]?.text ?? "").toContain("404");
  });

  it("round-trips write_note, refuses 409 on occupied track, lets editor unlink, and blocks non-author delete", async () => {
    suite.requireProject();
    const trackId = await suite.mkTrack("Notebook link flow");
    await callAsActor(owner, "create_note", {
      markdown: "[Verse]\nFirst line",
      trackId,
    });
    const noteId = (await notesQueries.noteIdForTrack(trackId))!;

    const written = await callAsActor(owner, "write_note", {
      noteId,
      markdown: "[Chorus]\nSing it loud",
    });
    expect(written.body.result?.structuredContent).toMatchObject({
      markdown: "[Chorus]\nSing it loud",
    });

    // Another free note cannot be linked while the track already has one.
    await callAsActor(owner, "create_note", { markdown: "Free note" });
    const list = (await callAsActor(owner, "list_notes", {})).body.result
      ?.structuredContent as { notes: { id: number; track: unknown }[] };
    const freeId = list.notes.find((n) => n.track == null)!.id;
    const conflict = await callAsActor(owner, "link_note", {
      noteId: freeId,
      trackId,
    });
    expect(conflict.body.result?.isError).toBe(true);
    expect(conflict.body.result?.content?.[0]?.text ?? "").toContain("409");

    // Non-author project editor can unlink, but cannot delete.
    const unlinked = await callAsActor(editor, "unlink_note", { noteId });
    expect(unlinked.body.result?.structuredContent).toEqual({ note: null });
    await callAsActor(owner, "link_note", { noteId, trackId });
    const deleted = await callAsActor(editor, "delete_note", { noteId });
    expect(deleted.body.result?.isError).toBe(true);
    expect(deleted.body.result?.content?.[0]?.text ?? "").toContain("403");
  });
});
