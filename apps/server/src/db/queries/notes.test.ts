import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, spyOn } from "bun:test";
import { Client } from "pg";
import { deleteTrack } from "../../entities/track/queries.js";
import { db } from "../index.js";
import { users } from "../schema/auth.js";
import { notes } from "../schema/notes.js";
import { members, projects } from "../schema/projects.js";
import { tracks } from "../schema/tracks.js";
import { seedScale } from "../../test/priority.js";
import { invalidateMembershipCache } from "./authorization.js";
import { moveTrackToProject } from "./move.js";
import { withDefaultLevel } from "./priority-levels.js";
import {
  createNote,
  getNote,
  linkNote,
  listNotes,
  saveNote,
  unlinkNote,
} from "./notes.js";
import { searchTracks } from "./search.js";

/**
 * HTTP CRUD, permissions, and optimistic locking live in `routes/notes.test.ts`.
 * This suite covers the query-layer crypto invariants: key-scope wrapping across
 * link/unlink, departed-author ownership, author-only pinning, and lazy envelope
 * repair after track deletion or cross-project move.
 */
let author: string;
let editor: string;
let viewer: string;
let projectId: number;

const seededProjects: number[] = [];
const seededUsers: string[] = [];

let counter = 0;
const unique = (label: string) =>
  `${label}-${Date.now()}-${counter++}-${Math.random().toString(36).slice(2, 6)}`;

async function seedUser(label: string): Promise<string> {
  const id = unique(label).replace(/[^a-zA-Z0-9-]/g, "");
  await db
    .insert(users)
    .values({ id, name: label, email: `${id}@example.com` });
  seededUsers.push(id);
  return id;
}

async function seedProject(label: string): Promise<number> {
  const [row] = await db
    .insert(projects)
    .values({ name: unique(label) })
    .returning({ id: projects.id });
  seededProjects.push(row!.id);
  await seedScale(row!.id);
  return row!.id;
}

const seedMember = async (
  project: number,
  userId: string,
  role: "viewer" | "editor" | "admin" | "owner"
) => {
  await db.insert(members).values({ projectId: project, userId, role });
  invalidateMembershipCache(userId, project);
};

async function seedTrack(project = projectId): Promise<number> {
  const [row] = await db
    .insert(tracks)
    .values(
      await withDefaultLevel({
        title: unique("Track"),
        artists: [],
        projectId: project,
      })
    )
    .returning({ id: tracks.id });
  return row!.id;
}

const doc = (...lines: string[]) =>
  lines.map((text) => ({
    type: "paragraph",
    content: [{ type: "text", text }],
  }));

const storedRow = async (noteId: number) =>
  (await db.select().from(notes).where(eq(notes.id, noteId)))[0];

beforeAll(async () => {
  author = await seedUser("Author");
  editor = await seedUser("Editor");
  viewer = await seedUser("Viewer");
  projectId = await seedProject("Notes");
  await seedMember(projectId, author, "owner");
  await seedMember(projectId, editor, "editor");
  await seedMember(projectId, viewer, "viewer");
});

afterAll(async () => {
  for (const id of seededProjects) {
    await db.delete(projects).where(eq(projects.id, id));
  }
  for (const id of seededUsers) {
    await db.delete(users).where(eq(users.id, id));
  }
});

describe("note encryption key scopes and ownership", () => {
  it("wraps unlinked keys for the author and re-wraps to project scope on link and back on unlink", async () => {
    const trackId = await seedTrack();
    const note = await createNote(author, { body: doc("To be linked") });
    expect((await storedRow(note.id))?.keyScope).toBe(`user:${author}`);

    const linked = await linkNote(note.id, author, trackId);
    expect((await storedRow(note.id))?.keyScope).toBe(`project:${projectId}`);
    expect(linked.note.body).toEqual(doc("To be linked"));

    const unlinked = await unlinkNote(note.id, author);
    expect((await storedRow(note.id))?.keyScope).toBe(`user:${author}`);
    expect(unlinked.note?.body).toEqual(doc("To be linked"));
  });

  it("keeps full note access for an author who has left the project, and refuses non-author pinning", async () => {
    const trackId = await seedTrack();
    const note = await createNote(author, { body: doc("Still mine"), trackId });

    await expect(
      saveNote(note.id, editor, note.version, { pinned: true })
    ).rejects.toMatchObject({ status: 403 });

    await db
      .delete(members)
      .where(and(eq(members.userId, author), eq(members.projectId, projectId)));
    invalidateMembershipCache(author, projectId);

    const read = await getNote(note.id, author);
    expect(read.can).toEqual({ write: true, unlink: true, delete: true });
    const saved = await saveNote(note.id, author, read.version, {
      body: doc("Written from outside"),
    });
    expect(saved.title).toBe("Written from outside");

    await seedMember(projectId, author, "owner");
  });
});

describe("envelope repair", () => {
  it("returns a note to author scope without bumping updatedAt when its track is deleted", async () => {
    const trackId = await seedTrack();
    const note = await createNote(author, { body: doc("Orphaned"), trackId });
    expect((await storedRow(note.id))?.keyScope).toBe(`project:${projectId}`);

    await deleteTrack(trackId);

    const read = await getNote(note.id, author);
    expect(read.track).toBeNull();
    expect(read.body).toEqual(doc("Orphaned"));
    expect(read.updatedAt).toEqual(note.updatedAt);
    expect((await storedRow(note.id))?.keyScope).toBe(`user:${author}`);
  });

  it("re-wraps for the target project and hands readers over when its track moves", async () => {
    const target = await seedProject("Second Home");
    const newEditor = await seedUser("New Editor");
    await seedMember(target, author, "owner");
    await seedMember(target, newEditor, "editor");
    const trackId = await seedTrack();
    const note = await createNote(author, {
      body: doc("Handed over"),
      trackId,
    });

    await expect(getNote(note.id, newEditor)).rejects.toMatchObject({
      status: 404,
    });
    await moveTrackToProject(trackId, target, author);

    const read = await getNote(note.id, newEditor);
    expect(read.can.write).toBe(true);
    expect(read.body).toEqual(doc("Handed over"));
    expect((await storedRow(note.id))?.keyScope).toBe(`project:${target}`);
    await expect(getNote(note.id, viewer)).rejects.toMatchObject({
      status: 404,
    });
  });
});

describe("notes TOCTOU and projection invariants (server-db-and-queries-10, -14)", () => {
  it("increments version on linkNote and unlinkNote so a stale saveNote after unlink fails with 409", async () => {
    const trackId = await seedTrack();
    const note = await createNote(author, { body: doc("Draft") });
    expect(note.version).toBe(1);

    const linked = await linkNote(note.id, author, trackId);
    expect(linked.note.version).toBe(2);

    const editorView = await getNote(note.id, editor);
    expect(editorView.version).toBe(2);

    const unlinked = await unlinkNote(note.id, author);
    expect(unlinked.note?.version).toBe(3);

    // Former editor holding stale version 2 can no longer see (404) or save over the unlinked note.
    await expect(
      saveNote(note.id, editor, editorView.version, {
        body: doc("Stale overwrite"),
      })
    ).rejects.toMatchObject({ status: 404 });

    // Even the author holding stale pre-unlink version 2 gets 409.
    await expect(
      saveNote(note.id, author, editorView.version, {
        body: doc("Stale author overwrite"),
      })
    ).rejects.toMatchObject({ status: 409 });
  });

  it("prevents concurrent linkNote calls from stealing an already-linked note", async () => {
    const trackA = await seedTrack();
    const trackB = await seedTrack();
    const note = await createNote(author, { body: doc("Race link") });

    const settled = await Promise.allSettled([
      linkNote(note.id, author, trackA),
      linkNote(note.id, author, trackB),
    ]);

    const fulfilled = settled.filter((r) => r.status === "fulfilled");
    const rejected = settled.filter((r) => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    const reason = (rejected[0] as PromiseRejectedResult).reason as {
      status?: number;
    };
    expect(reason.status).toBeDefined();
    expect([403, 409]).toContain(reason.status!);

    const winner = (
      fulfilled[0] as PromiseFulfilledResult<
        Awaited<ReturnType<typeof linkNote>>
      >
    ).value;
    expect((await storedRow(note.id))?.trackId).toBe(winner.link.trackId);
  });

  it("omits notes.body from listNotes and searchLinkedTrackLyrics projections", async () => {
    const trackMatch = await seedTrack();
    const trackOther = await seedTrack();
    const uniqueWord = "xylophonemeteorquartet";
    await createNote(author, {
      trackId: trackMatch,
      body: doc(`Unique lyrics ${uniqueWord}`),
    });
    await createNote(author, {
      trackId: trackOther,
      body: doc("Unrelated verses"),
    });

    const capturedSql: string[] = [];
    const origClientQuery = Client.prototype.query as (
      ...args: unknown[]
    ) => unknown;
    const querySpy = spyOn(
      Client.prototype,
      "query" as never
    ).mockImplementation(function (this: Client, ...args: unknown[]) {
      const text =
        typeof args[0] === "string"
          ? args[0]
          : (args[0] as { text?: string } | undefined)?.text;
      if (typeof text === "string") capturedSql.push(text);
      return origClientQuery.apply(this, args);
    } as never);

    try {
      const listed = await listNotes(author);
      expect(listed.some((n) => n.title.includes(uniqueWord))).toBe(true);

      const hits = await searchTracks(projectId, uniqueWord);
      expect(hits.map((h) => h.id)).toContain(trackMatch);
      expect(hits.map((h) => h.id)).not.toContain(trackOther);
    } finally {
      querySpy.mockRestore();
    }

    const noteSelects = capturedSql.filter(
      (q) => q.includes('"notes"') && q.toLowerCase().includes("select")
    );
    expect(noteSelects.length).toBeGreaterThanOrEqual(2);
    for (const q of noteSelects) {
      expect(q).not.toContain('"notes"."body"');
    }
  });
});
