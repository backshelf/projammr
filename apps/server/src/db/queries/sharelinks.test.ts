import { eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { signUpAndSignIn, type Actor } from "../../test/fixtures.js";
import { db } from "../index.js";
import { assets } from "../schema/assets.js";
import { comments } from "../schema/comments.js";
import { members, projects } from "../schema/projects.js";
import { sharelinkSnapshotTrackAudios } from "../schema/sharelinks.js";
import { trackAudios, tracks } from "../schema/tracks.js";
import { seedScale } from "../../test/priority.js";
import {
  convertSharelink,
  createShareComment,
  createSharelink,
  deleteShareComment,
  getSharelink,
  revokeSharelink,
  updateShareComment,
  updateSharelink,
} from "./sharelinks.js";

/**
 * Route-level sharelink access, revocation, snapshots, and guest commenting live
 * in `routes/sharelinks.test.ts`. This file covers query-level invariants not
 * exercised there: connected↔snapshot conversion cleanup, extending an expired
 * link, preserving comments on revoke, and cross-guest/cross-link comment guards.
 */
let projectId: number;
let priorityId: number;
let trackId: number;
let secondTrackAudioId: number;
let primaryTrackAudioId: number;
let editor: Actor;
let viewer: Actor;
let outsider: Actor;

async function makeAudio(name: string, isPrimary: boolean, version: number) {
  const [asset] = await db
    .insert(assets)
    .values({
      name,
      type: "audio/wav",
      size: 1,
      assetPath: `x/${name}`,
      projectId,
    })
    .returning({ id: assets.id });
  const [audio] = await db
    .insert(trackAudios)
    .values({ trackId, assetId: asset!.id, version, isPrimary })
    .returning({ id: trackAudios.id });
  return audio!.id;
}

async function status(fn: () => Promise<unknown>): Promise<number> {
  try {
    await fn();
    return 200;
  } catch (error) {
    if (error instanceof HTTPException) return error.status;
    throw error;
  }
}

beforeAll(async () => {
  const [project] = await db
    .insert(projects)
    .values({ name: `Sharelinks Test ${Date.now()}` })
    .returning({ id: projects.id });
  projectId = project!.id;
  priorityId = await seedScale(projectId);

  editor = await signUpAndSignIn("Sharelinks Editor");
  viewer = await signUpAndSignIn("Sharelinks Viewer");
  outsider = await signUpAndSignIn("Sharelinks Outsider");
  await db.insert(members).values([
    { projectId, userId: editor.userId, role: "editor" },
    { projectId, userId: viewer.userId, role: "viewer" },
  ]);

  const [track] = await db
    .insert(tracks)
    .values({ title: "Shared Track", artists: [], projectId, priorityId })
    .returning({ id: tracks.id });
  trackId = track!.id;

  primaryTrackAudioId = await makeAudio("primary.wav", true, 1);
  secondTrackAudioId = await makeAudio("alt-take.wav", false, 2);
});

afterAll(async () => {
  await db.delete(projects).where(eq(projects.id, projectId));
});

describe("sharelink lifecycle invariants", () => {
  it("refuses viewer and outsider creation, and allows extending an expired link back to active", async () => {
    expect(
      await status(() =>
        createSharelink(
          "connected",
          { entityType: "track", entityId: trackId },
          viewer.userId
        )
      )
    ).toBe(403);
    expect(
      await status(() =>
        createSharelink(
          "connected",
          { entityType: "track", entityId: trackId },
          outsider.userId
        )
      )
    ).toBe(403);

    const link = await createSharelink(
      "connected",
      {
        entityType: "track",
        entityId: trackId,
        expiresAt: new Date(Date.now() - 1000),
      },
      editor.userId
    );
    expect(await status(() => getSharelink(link.token))).toBe(410);

    await updateSharelink(link.token, editor.userId, {
      expiresAt: new Date(Date.now() + 60_000),
    });
    expect((await getSharelink(link.token)).token).toBe(link.token);
  });

  it("freezes a connected link into a snapshot and cleans up snapshot rows when converted back", async () => {
    const link = await createSharelink(
      "connected",
      { entityType: "track", entityId: trackId },
      editor.userId
    );

    const asSnapshot = await convertSharelink(link.token, editor.userId, {
      shareType: "snapshot",
    });
    expect(asSnapshot.shareType).toBe("snapshot");
    expect(
      await db
        .select()
        .from(sharelinkSnapshotTrackAudios)
        .where(eq(sharelinkSnapshotTrackAudios.sharelinkId, asSnapshot.id))
    ).toHaveLength(1);

    const backToConnected = await convertSharelink(link.token, editor.userId, {
      shareType: "connected",
    });
    expect(backToConnected.shareType).toBe("connected");
    expect(
      await db
        .select()
        .from(sharelinkSnapshotTrackAudios)
        .where(eq(sharelinkSnapshotTrackAudios.sharelinkId, asSnapshot.id))
    ).toHaveLength(0);
  });

  it("keeps comments written through a revoked link", async () => {
    const link = await createSharelink(
      "connected",
      { entityType: "track", entityId: trackId },
      editor.userId
    );
    const guest = await signUpAndSignIn("Sharelinks Guest Revoke");
    const comment = await createShareComment(link.token, guest.userId, {
      trackAudioId: primaryTrackAudioId,
      content: "Written before the revoke",
    });
    await revokeSharelink(link.token, editor.userId);

    const [row] = await db
      .select({ id: comments.id })
      .from(comments)
      .where(eq(comments.id, comment.id));
    expect(row).toBeDefined();
  });

  it("forbids guests from amending another guest's comment or reaching comments outside the share's granted versions", async () => {
    const granting = await createSharelink(
      "connected",
      { entityType: "track", entityId: trackId },
      editor.userId
    );
    const author = await signUpAndSignIn("Sharelinks Guest F");
    const bystander = await signUpAndSignIn("Sharelinks Guest G");

    const comment = await createShareComment(granting.token, author.userId, {
      trackAudioId: primaryTrackAudioId,
      content: "Mine",
    });

    expect(
      await status(() =>
        updateShareComment(granting.token, bystander.userId, comment.id, {
          content: "Not yours",
        })
      )
    ).toBe(403);
    expect(
      await status(() =>
        deleteShareComment(granting.token, bystander.userId, comment.id)
      )
    ).toBe(403);

    // Another link pointing at a different version must not reach this comment.
    const elsewhere = await createSharelink(
      "snapshot",
      {
        entityType: "track",
        entityId: trackId,
        snapshotOverrides: {
          title: "Alt take only",
          trackAudios: [{ id: secondTrackAudioId }],
        },
      },
      editor.userId
    );
    expect(
      await status(() =>
        updateShareComment(elsewhere.token, author.userId, comment.id, {
          content: "Reaching",
        })
      )
    ).toBe(404);
    expect(
      await status(() =>
        createShareComment(granting.token, author.userId, {
          trackAudioId: secondTrackAudioId,
          content: "Unshared version",
        })
      )
    ).toBe(404);
  });
});
