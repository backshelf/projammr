import { eq } from "drizzle-orm";
import { describe, expect, it } from "bun:test";
import { db } from "../../db/index.js";
import { assets } from "../../db/schema/assets.js";
import { invites, members } from "../../db/schema/projects.js";
import { saves } from "../../db/schema/saves.js";
import { trackAudios } from "../../db/schema/tracks.js";
import { setupSuite } from "../../test/fixtures.js";

const suite = setupSuite("ProjectSetup");
const { requireProject, requestAs, expectAccess, throwawayProject } = suite;

type Project = Awaited<ReturnType<typeof throwawayProject>>;

const setupOf = async ({ id, owner }: Project) => {
  const res = await requestAs(owner, `/projects/${id}/setup`);
  expect(res.status).toBe(200);
  return res.json();
};

const create = async (
  { id, owner }: Project,
  path: "/tracks" | "/sessions",
  body: Record<string, unknown>
) => {
  const res = await requestAs(owner, path, {
    method: "POST",
    body: JSON.stringify({ projectId: id, ...body }),
  });
  expect(res.status).toBe(201);
  return ((await res.json()) as { id: number }).id;
};

/** A project whose owner is its only member. */
const soloProject = async (name: string) => {
  const project = await throwawayProject(name);
  await db.delete(members).where(eq(members.userId, project.editor.userId));
  return project;
};

const NOTHING = { hasAudio: false, hasSaves: false, hasCompany: false };

describe("GET /projects/:id/setup", () => {
  it("is open to every member and nobody else", async () => {
    requireProject();
    await expectAccess("GET", `/projects/${suite.projectId}/setup`, {
      viewer: 200,
      editor: 200,
      owner: 200,
    });
  });

  it("asks for a version to listen to, not just a track", async () => {
    requireProject();
    const project = await soloProject("Audio");
    expect(await setupOf(project)).toEqual(NOTHING);

    const trackId = await create(project, "/tracks", {
      title: "Only an idea",
      artists: ["A"],
    });
    expect(await setupOf(project)).toEqual(NOTHING);

    const [asset] = await db
      .insert(assets)
      .values({
        name: "bounce.wav",
        type: "audio/wav",
        size: 0,
        assetPath: `./static/assets/setup-${project.id}.wav`,
        projectId: project.id,
      })
      .returning({ id: assets.id });
    await db
      .insert(trackAudios)
      .values({ trackId, assetId: asset!.id, version: 1 });
    expect(await setupOf(project)).toEqual({ ...NOTHING, hasAudio: true });
  });

  it("asks for a save, not just a session made by hand", async () => {
    requireProject();
    const project = await soloProject("Saves");
    const sessionId = await create(project, "/sessions", {
      name: "Set",
      daw: "ableton",
    });
    expect(await setupOf(project)).toEqual(NOTHING);

    await db.insert(saves).values({
      sessionId,
      projectId: project.id,
      fileUpdatedAt: new Date(),
      source: "dit",
    });
    expect(await setupOf(project)).toEqual({ ...NOTHING, hasSaves: true });
  });

  it("counts a second member or a pending invite as company", async () => {
    requireProject();
    expect(await setupOf(await throwawayProject("Band"))).toEqual({
      ...NOTHING,
      hasCompany: true,
    });

    const project = await soloProject("Invited");
    await db.insert(invites).values({
      projectId: project.id,
      email: "mix@example.com",
      token: `setup-${project.id}`,
      expiresAt: new Date(Date.now() + 60_000),
    });
    expect(await setupOf(project)).toEqual({ ...NOTHING, hasCompany: true });

    await db
      .update(invites)
      .set({ declinedAt: new Date() })
      .where(eq(invites.projectId, project.id));
    expect(await setupOf(project)).toEqual(NOTHING);
  });
});
