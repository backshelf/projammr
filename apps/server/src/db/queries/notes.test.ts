import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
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
  saveNote,
  unlinkNote,
} from "./notes.js";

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
