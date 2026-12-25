import { and, eq, getColumns } from "drizzle-orm";
import { Client } from "pg";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { app } from "../app.js";
import { db } from "../db/index.js";
import { withProjectPolicyForTest } from "../db/queries/project-policy.js";
import { collectionTracks } from "../db/schema/collections.js";
import { comments } from "../db/schema/comments.js";
import { sharelinks } from "../db/schema/sharelinks.js";
import {
  LAZY_TRACK_AUDIO_COLUMNS,
  trackAudios,
  tracks,
} from "../db/schema/tracks.js";
import {
  baseUrl,
  cookieHeaders,
  setupSuite,
  signInAsGuest,
  testImage,
} from "../test/fixtures.js";
import {
  restoreInstancePolicy,
  stubInstancePolicy,
} from "../test/instance-policy.js";

/**
 * Every guest in this file signs in from the same address, and there are more
 * of them than the `guest-signin` bucket's burst: room enough that the bucket,
 * which `rate-limit.test.ts` covers, never decides a case here.
 */
const GUEST_SIGNIN_ROOM = {
  rateLimits: { "guest-signin": { burst: 50, perMinute: 50 } },
};

beforeEach(() => {
  stubInstancePolicy(GUEST_SIGNIN_ROOM);
});

afterEach(() => {
  restoreInstancePolicy();
});

const suite = setupSuite("Sharelinks routes");
const {
  owner,
  requireProject,
  request,
  requestAs,
  mkTrack,
  mkCollection,
  mkSession,
  throwawayProject,
  uploadAsset,
  uploadTypedAsset,
  uploadImage,
} = suite;

/** A track with one audio version behind it, bypassing the upload pipeline —
 *  these tests are about the share routes, not about transcoding. */
async function mkSharedTrack(title: string) {
  const trackId = await mkTrack(title);
  const asset = await uploadAsset(`${title}.jpeg`);
  const [audio] = await db
    .insert(trackAudios)
    .values({ trackId, assetId: asset.id, version: 1, isPrimary: true })
    .returning({ id: trackAudios.id });
  return { trackId, trackAudioId: audio!.id };
}

/** Nothing creates a link already expired, so age one behind the API's back. */
const expire = (token: string) =>
  db
    .update(sharelinks)
    .set({ expiresAt: new Date("2020-01-01") })
    .where(eq(sharelinks.token, token));

const setEnabled = (token: string, enabled: boolean) =>
  request("owner", `/share/${token}`, {
    method: "PATCH",
    body: JSON.stringify({ enabled }),
  });

async function mkShare(trackId: number, body: Record<string, unknown> = {}) {
  const res = await request("owner", "/share/connected", {
    method: "POST",
    body: JSON.stringify({ entityType: "track", entityId: trackId, ...body }),
  });
  expect(res.status).toBe(201);
  return (await res.json()) as { token: string; tracks: { id: number }[] };
}

describe("share links", () => {
  it("serves the share to a caller holding nothing but the token", async () => {
    requireProject();
    const { trackId, trackAudioId } = await mkSharedTrack("Open Share");
    const { token } = await mkShare(trackId);

    const read = await request("anonymous", `/share/${token}`);
    expect(read.status).toBe(200);
    const share = await read.json();
    expect(share.tracks[0].trackAudio.id).toBe(trackAudioId);

    const thread = await request(
      "anonymous",
      `/share/${token}/comments?id=${trackAudioId}`
    );
    expect(thread.status).toBe(200);
    expect(await thread.json()).toEqual([]);
  });

  it("rejects a token that grants no such track", async () => {
    requireProject();
    const { trackId } = await mkSharedTrack("Narrow Share");
    const other = await mkSharedTrack("Other Track");
    const { token } = await mkShare(trackId);

    const thread = await request(
      "anonymous",
      `/share/${token}/comments?id=${other.trackAudioId}`
    );
    expect(thread.status).toBe(404);
  });

  it("turning a link off 410s every guest route, keeps it manageable, and turning it back on restores it", async () => {
    requireProject();
    const { trackId, trackAudioId } = await mkSharedTrack("Revoked Share");
    const { token } = await mkShare(trackId);

    // Live responses never leak revokedAt.
    expect(
      await (await request("anonymous", `/share/${token}`)).text()
    ).not.toContain("revokedAt");

    expect((await setEnabled(token, false)).status).toBe(200);
    const [first] = await db
      .select({ revokedAt: sharelinks.revokedAt })
      .from(sharelinks)
      .where(eq(sharelinks.token, token));
    expect((await setEnabled(token, false)).status).toBe(200);
    const [second] = await db
      .select({ revokedAt: sharelinks.revokedAt })
      .from(sharelinks)
      .where(eq(sharelinks.token, token));
    expect(second!.revokedAt).toEqual(first!.revokedAt!);

    for (const path of [
      `/share/${token}`,
      `/share/${token}/stream?id=${trackAudioId}`,
      `/share/${token}/cover/${trackAudioId}?w=64`,
      `/share/${token}/comments?id=${trackAudioId}`,
      `/share/${token}/download`,
    ]) {
      const res = await request("anonymous", path);
      expect(res.status).toBe(410);
      const body = await res.text();
      expect(JSON.parse(body)).toMatchObject({ code: "revoked" });
      expect(body).not.toContain("Revoked Share");
    }

    const listed = await (
      await request("owner", `/share?entityType=track&entityId=${trackId}`)
    ).json();
    expect(listed).toEqual([
      expect.objectContaining({ token, enabled: false }),
    ]);

    const on = await setEnabled(token, true);
    expect(await on.json()).toMatchObject({ token, enabled: true });
    expect((await request("anonymous", `/share/${token}`)).status).toBe(200);
  });

  it("deletes a link for good, which only an editor may do, and keeps its comments", async () => {
    requireProject();
    const { trackId, trackAudioId } = await mkSharedTrack("Deleted Share");
    const { token } = await mkShare(trackId);
    const guest = await signInAsGuest();
    const posted = await app.request(`${baseUrl}/share/${token}/comments`, {
      method: "POST",
      headers: cookieHeaders(guest),
      body: JSON.stringify({ trackAudioId, content: "Kept" }),
    });
    const { id } = (await posted.json()) as { id: number };

    for (const actor of ["viewer", "outsider"] as const) {
      expect(
        (await request(actor, `/share/${token}`, { method: "DELETE" })).status
      ).toBe(403);
    }
    expect(
      (await request("editor", `/share/${token}`, { method: "DELETE" })).status
    ).toBe(204);
    expect((await request("anonymous", `/share/${token}`)).status).toBe(404);
    expect((await setEnabled(token, true)).status).toBe(404);
    const [kept] = await db
      .select({ sharelinkId: comments.sharelinkId })
      .from(comments)
      .where(eq(comments.id, id));
    expect(kept).toEqual({ sharelinkId: null });
  });

  it("distinguishes 404 unknown, 410 expired, and 410 revoked (revoked wins over expired)", async () => {
    requireProject();
    const missing = await request("anonymous", "/share/never-issued");
    expect(missing.status).toBe(404);
    expect((await missing.json()).code).toBeUndefined();

    const { trackId } = await mkSharedTrack("Expired Share");
    const { token } = await mkShare(trackId);
    await expire(token);
    const expired = await request("anonymous", `/share/${token}`);
    expect(expired.status).toBe(410);
    expect((await expired.json()).code).toBe("expired");

    await setEnabled(token, false);
    const both = await request("anonymous", `/share/${token}`);
    expect(both.status).toBe(410);
    expect((await both.json()).code).toBe("revoked");
  });

  it("lets a guest post, reply, edit, and delete a comment, and refuses anonymous posts with 401", async () => {
    requireProject();
    const { trackId, trackAudioId } = await mkSharedTrack("Guest Comments");
    const { token } = await mkShare(trackId);
    const guest = await signInAsGuest();

    expect(
      (
        await request("anonymous", `/share/${token}/comments`, {
          method: "POST",
          body: JSON.stringify({ trackAudioId, content: "Anonymous" }),
        })
      ).status
    ).toBe(401);

    const posted = await app.request(`${baseUrl}/share/${token}/comments`, {
      method: "POST",
      headers: cookieHeaders(guest),
      body: JSON.stringify({
        trackAudioId,
        content: "Snare is late here",
        positionMs: 4200,
      }),
    });
    expect(posted.status).toBe(201);
    const comment = await posted.json();
    expect(comment.positionMs).toBe(4200);

    expect(
      (
        await app.request(`${baseUrl}/share/${token}/comments`, {
          method: "POST",
          headers: cookieHeaders(guest),
          body: JSON.stringify({
            trackAudioId,
            content: "Never mind",
            parentId: comment.id,
          }),
        })
      ).status
    ).toBe(201);

    const edited = await app.request(
      `${baseUrl}/share/${token}/comments/${comment.id}`,
      {
        method: "PATCH",
        headers: cookieHeaders(guest),
        body: JSON.stringify({ content: "Snare drags a little" }),
      }
    );
    expect(edited.status).toBe(200);
    expect((await edited.json()).content).toBe("Snare drags a little");

    expect(
      (
        await app.request(`${baseUrl}/share/${token}/comments/${comment.id}`, {
          method: "DELETE",
          headers: cookieHeaders(guest),
        })
      ).status
    ).toBe(204);
  });

  it("tells a guest they may amend only their own comments and resolve none", async () => {
    requireProject();
    const { trackId, trackAudioId } = await mkSharedTrack("Guest Can");
    const { token } = await mkShare(trackId);
    const guest = await signInAsGuest();

    const post = async (cookie: string, content: string, parentId?: number) => {
      const res = await app.request(`${baseUrl}/share/${token}/comments`, {
        method: "POST",
        headers: cookieHeaders(cookie),
        body: JSON.stringify({ trackAudioId, content, parentId }),
      });
      expect(res.status).toBe(201);
      return (await res.json()) as {
        id: number;
        viewerCan: { amend: boolean; resolve: boolean };
      };
    };

    const mine = await post(guest, "Guest note");
    const teams = await post(owner.cookie, "Team note");
    await post(owner.cookie, "Team reply", mine.id);
    expect(mine.viewerCan).toEqual({ amend: true, resolve: false });

    const read = await app.request(
      `${baseUrl}/share/${token}/comments?id=${trackAudioId}`,
      { headers: cookieHeaders(guest) }
    );
    const thread = (await read.json()) as {
      id: number;
      resolver: unknown;
      viewerCan: { amend: boolean; resolve: boolean };
      replies: { viewerCan: { amend: boolean; resolve: boolean } }[];
    }[];

    const own = thread.find((c) => c.id === mine.id)!;
    expect(own.resolver).toBeNull();
    expect(own.viewerCan).toEqual({ amend: true, resolve: false });
    expect(own.replies[0]!.viewerCan).toEqual({ amend: false, resolve: false });
    expect(thread.find((c) => c.id === teams.id)!.viewerCan).toEqual({
      amend: false,
      resolve: false,
    });
  });

  it("while guest access is off, turns away a signed-out reader and a guest but still serves a member", async () => {
    requireProject();
    const { trackId, trackAudioId } = await mkSharedTrack("Members Only");
    const { token } = await mkShare(trackId);
    const guest = await signInAsGuest();
    stubInstancePolicy({
      ...GUEST_SIGNIN_ROOM,
      access: { guestAccess: false },
    });

    const signedOut = await request("anonymous", `/share/${token}`);
    expect(signedOut.status).toBe(401);
    expect(
      (await request("anonymous", `/share/${token}/stream?id=${trackAudioId}`))
        .status
    ).toBe(401);

    const asGuest = await app.request(`${baseUrl}/share/${token}`, {
      headers: cookieHeaders(guest),
    });
    expect(asGuest.status).toBe(401);
    const guestComment = await app.request(
      `${baseUrl}/share/${token}/comments`,
      {
        method: "POST",
        headers: cookieHeaders(guest),
        body: JSON.stringify({ trackAudioId, content: "Let me in" }),
      }
    );
    expect(guestComment.status).toBe(401);

    const member = await request("owner", `/share/${token}`);
    expect(member.status).toBe(200);
  });

  it("serves shared cover in webp/jpeg at offered widths, rejects unsupported widths/formats, and 404s bare tracks", async () => {
    requireProject();
    const { trackId, trackAudioId } = await mkSharedTrack("Covered Share");
    const { trackId: bareTrackId, trackAudioId: bareAudioId } =
      await mkSharedTrack("Bare Share");
    const image = await uploadImage("share-cover.jpeg");
    await db
      .update(tracks)
      .set({ image: image.assetPath })
      .where(eq(tracks.id, trackId));

    const { token } = await mkShare(trackId);
    const { token: bareToken } = await mkShare(bareTrackId);
    const path = `/share/${token}/cover/${trackAudioId}`;

    const webp = await request("anonymous", `${path}?w=64`);
    expect(webp.status).toBe(200);
    expect(webp.headers.get("content-type")).toBe("image/webp");

    const jpeg = await request("anonymous", `${path}?w=1024&format=jpeg`);
    expect(jpeg.status).toBe(200);
    expect(jpeg.headers.get("content-type")).toBe("image/jpeg");
    expect(
      (await sharp(Buffer.from(await jpeg.arrayBuffer())).metadata()).format
    ).toBe("jpeg");

    expect((await request("anonymous", `${path}?w=100`)).status).toBe(400);
    expect((await request("anonymous", `${path}?w=64&format=png`)).status).toBe(
      400
    );
    expect(
      (await request("anonymous", `/share/${bareToken}/cover/${bareAudioId}`))
        .status
    ).toBe(404);
  });

  it("lists an entity's links (including expired) strictly for editors+", async () => {
    requireProject();
    const { trackId } = await mkSharedTrack("Listed Share");
    const { trackId: otherTrackId } = await mkSharedTrack("Unlisted Share");
    const live = await mkShare(trackId);
    const expired = await mkShare(trackId);
    await expire(expired.token);
    const other = await mkShare(otherTrackId);

    const path = `/share?entityType=track&entityId=${trackId}`;
    expect((await request("anonymous", path)).status).toBe(401);
    expect((await request("outsider", path)).status).toBe(403);
    expect((await request("viewer", path)).status).toBe(403);

    const listed = await request("editor", path);
    expect(listed.status).toBe(200);
    const tokens = ((await listed.json()) as { token: string }[]).map(
      (link) => link.token
    );
    expect(tokens).toContain(live.token);
    expect(tokens).toContain(expired.token);
    expect(tokens).not.toContain(other.token);
  });

  it("offers snapshot version options newest-first and collection tracks in running order", async () => {
    requireProject();
    const collectionId = await mkCollection("Ordered Options");
    const first = await mkSharedTrack("Options Track A");
    const second = await mkSharedTrack("Options Track B");
    const v2 = await uploadAsset("two-versions-b.jpeg");
    const [v2Audio] = await db
      .insert(trackAudios)
      .values({
        trackId: first.trackId,
        assetId: v2.id,
        version: 2,
        isPrimary: false,
      })
      .returning({ id: trackAudios.id });

    for (const [trackNumber, track] of [second, first].entries()) {
      await request("owner", `/collections/${collectionId}/tracks`, {
        method: "POST",
        body: JSON.stringify({
          trackId: track.trackId,
          trackNumber: trackNumber + 1,
        }),
      });
    }

    const trackOpts = (await (
      await request(
        "owner",
        `/share/options?entityType=track&entityId=${first.trackId}`
      )
    ).json()) as { tracks: { id: number; audios: { id: number }[] }[] };
    expect(trackOpts.tracks[0]!.audios.map((a) => a.id)).toEqual([
      v2Audio!.id,
      first.trackAudioId,
    ]);

    const collOpts = (await (
      await request(
        "owner",
        `/share/options?entityType=collection&entityId=${collectionId}`
      )
    ).json()) as { tracks: { id: number; position: number }[] };
    expect(collOpts.tracks.map((t) => [t.id, t.position])).toEqual([
      [second.trackId, 1],
      [first.trackId, 2],
    ]);
  });

  it("rejects snapshot with foreign version atomically and freezes title/cover without leaking real names", async () => {
    requireProject();
    const { trackId, trackAudioId } = await mkSharedTrack("Testina Aguilera");
    const { trackAudioId: strangerId } = await mkSharedTrack("Somebody Else");
    const original = await uploadImage("snapshot-original.jpeg");
    await db
      .update(tracks)
      .set({ image: original.assetPath })
      .where(eq(tracks.id, trackId));

    // Foreign trackAudioId fails 400 and leaves no orphan sharelink row.
    expect(
      (
        await request("owner", "/share/snapshot", {
          method: "POST",
          body: JSON.stringify({
            entityType: "track",
            entityId: trackId,
            snapshotOverrides: {
              title: "Refused",
              trackAudios: [{ id: strangerId }],
            },
          }),
        })
      ).status
    ).toBe(400);
    expect(
      await db
        .select({ id: sharelinks.id })
        .from(sharelinks)
        .where(
          and(
            eq(sharelinks.entityType, "track"),
            eq(sharelinks.entityId, trackId)
          )
        )
    ).toEqual([]);

    // Blank snapshot title falls back to live title and freezes across later renames.
    const blankSnap = await (
      await request("owner", "/share/snapshot", {
        method: "POST",
        body: JSON.stringify({
          entityType: "track",
          entityId: trackId,
          snapshotOverrides: { title: "", trackAudios: [{ id: trackAudioId }] },
        }),
      })
    ).json();
    expect(blankSnap.title).toBe("Testina Aguilera");

    // Renamed snapshot hides real track/file name and freezes original cover.
    const renamedSnap = await (
      await request("owner", "/share/snapshot", {
        method: "POST",
        body: JSON.stringify({
          entityType: "track",
          entityId: trackId,
          downloadsEnabled: true,
          snapshotOverrides: {
            title: "The best song ever",
            trackAudios: [{ id: trackAudioId }],
          },
        }),
      })
    ).json();

    const replacement = await uploadImage("snapshot-replacement.jpeg");
    await request("owner", `/tracks/${trackId}`, {
      method: "PATCH",
      body: JSON.stringify({ title: "Renamed After Sharing" }),
    });
    await db
      .update(tracks)
      .set({ image: replacement.assetPath })
      .where(eq(tracks.id, trackId));

    const blankRead = await (
      await request("anonymous", `/share/${blankSnap.token}`)
    ).json();
    expect(blankRead.title).toBe("Testina Aguilera");

    const renamedRead = await (
      await request("anonymous", `/share/${renamedSnap.token}`)
    ).json();
    expect(renamedRead.title).toBe("The best song ever");
    expect(renamedRead.tracks[0].artwork.assetPath).toBe(original.assetPath);
    expect(JSON.stringify(renamedRead)).not.toContain("Testina Aguilera");
    expect(JSON.stringify(renamedRead)).not.toContain("Renamed After Sharing");

    const download = await request(
      "anonymous",
      `/share/${renamedSnap.token}/stream?id=${trackAudioId}&download`
    );
    expect(download.headers.get("content-disposition")).toBe(
      'attachment; filename="The best song ever.jpeg"'
    );
  });

  it("shows a guest only their own thread when comments are private", async () => {
    requireProject();
    const { trackId, trackAudioId } = await mkSharedTrack("Private Thread");
    const { token } = await mkShare(trackId, { privateComments: true });
    const guest = await signInAsGuest();
    const otherGuest = await signInAsGuest();

    const post = async (cookie: string, content: string, parentId?: number) => {
      const res = await app.request(`${baseUrl}/share/${token}/comments`, {
        method: "POST",
        headers: cookieHeaders(cookie),
        body: JSON.stringify({ trackAudioId, content, parentId }),
      });
      expect(res.status).toBe(201);
      return (await res.json()).id as number;
    };

    const mine = await post(guest, "Is the bridge too long?");
    await post(owner.cookie, "No, it lands well", mine);
    const theirs = await post(otherGuest, "Someone else's note");
    await post(owner.cookie, "Reply to someone else", theirs);

    const read = await app.request(
      `${baseUrl}/share/${token}/comments?id=${trackAudioId}`,
      { headers: cookieHeaders(guest) }
    );
    expect(read.status).toBe(200);
    const thread = (await read.json()) as {
      id: number;
      replies: { content: string }[];
    }[];
    expect(thread.map((comment) => comment.id)).toEqual([mine]);
    expect(thread[0]!.replies.map((reply) => reply.content)).toEqual([
      "No, it lands well",
    ]);
  });

  it("isolates private sharelink reply threads, rejects depth-2 replies, and checks revoked/expired tokens before commentId", async () => {
    requireProject();
    const { trackId, trackAudioId } = await mkSharedTrack("Private Isolation");
    const { token } = await mkShare(trackId, { privateComments: true });
    const guestA = await signInAsGuest();
    const guestB = await signInAsGuest();

    const postShare = (cookie: string, content: string, parentId?: number) =>
      app.request(`${baseUrl}/share/${token}/comments`, {
        method: "POST",
        headers: cookieHeaders(cookie),
        body: JSON.stringify({ trackAudioId, content, parentId }),
      });

    // Guest A creates a root comment, owner replies to it, Guest A replies to their own root.
    const rootRes = await postShare(guestA, "Guest A root");
    expect(rootRes.status).toBe(201);
    const rootId = (await rootRes.json()).id as number;

    const ownerReplyRes = await postShare(owner.cookie, "Owner reply", rootId);
    expect(ownerReplyRes.status).toBe(201);
    const ownerReplyId = (await ownerReplyRes.json()).id as number;

    const guestAReplyRes = await postShare(guestA, "Guest A follow-up", rootId);
    expect(guestAReplyRes.status).toBe(201);

    // Guest B cannot inject replies onto Guest A's root or onto a reply in Guest A's private thread;
    // both return the same 404 as a nonexistent parentId (no existence oracle).
    const probeNonexistent = await postShare(
      guestB,
      "Probe missing",
      999999999
    );
    const probeRoot = await postShare(guestB, "Injected on root", rootId);
    const probeReply = await postShare(
      guestB,
      "Injected on reply",
      ownerReplyId
    );
    expect(probeNonexistent.status).toBe(404);
    expect(probeRoot.status).toBe(404);
    expect(probeReply.status).toBe(404);

    // Depth-2 replies are rejected with 400 on both sharelink and project comment endpoints.
    const depth2Share = await postShare(
      guestA,
      "Depth 2 on share",
      ownerReplyId
    );
    expect(depth2Share.status).toBe(400);

    const depth2Project = await request("owner", "/comments", {
      method: "POST",
      body: JSON.stringify({
        targetType: "track_audio",
        targetId: trackAudioId,
        content: "Depth 2 on project",
        parentId: ownerReplyId,
      }),
    });
    expect(depth2Project.status).toBe(400);

    // Guest A's thread contains only the authorized replies.
    const threadRes = await app.request(
      `${baseUrl}/share/${token}/comments?id=${trackAudioId}`,
      { headers: cookieHeaders(guestA) }
    );
    expect(threadRes.status).toBe(200);
    const thread = (await threadRes.json()) as {
      id: number;
      replies: { content: string }[];
    }[];
    expect(thread).toHaveLength(1);
    expect(thread[0]!.replies.map((r) => r.content)).toEqual([
      "Owner reply",
      "Guest A follow-up",
    ]);

    // Revoking the sharelink yields uniform 410 on PATCH/DELETE regardless of commentId existence.
    expect((await setEnabled(token, false)).status).toBe(200);

    const guestC = await signInAsGuest();
    for (const commentId of [rootId, 999999999]) {
      const patchRes = await app.request(
        `${baseUrl}/share/${token}/comments/${commentId}`,
        {
          method: "PATCH",
          headers: cookieHeaders(guestC),
          body: JSON.stringify({ content: "Edit after revoke" }),
        }
      );
      expect(patchRes.status).toBe(410);
      expect((await patchRes.json()).code).toBe("revoked");

      const deleteRes = await app.request(
        `${baseUrl}/share/${token}/comments/${commentId}`,
        {
          method: "DELETE",
          headers: cookieHeaders(guestC),
        }
      );
      expect(deleteRes.status).toBe(410);
      expect((await deleteRes.json()).code).toBe("revoked");
    }
  });

  it("streams a share's audio with range support", async () => {
    requireProject();
    const { trackId, trackAudioId } = await mkSharedTrack("Seekable");
    const { token } = await mkShare(trackId);
    const streamPath = `/share/${token}/stream?id=${trackAudioId}`;

    const full = await request("anonymous", streamPath);
    expect(full.status).toBe(200);
    expect(full.headers.get("content-disposition")).toMatch(/^inline;/);
    expect(full.headers.get("accept-ranges")).toBe("bytes");
    const size = (await full.arrayBuffer()).byteLength;

    const ranged = await request("anonymous", streamPath, {
      headers: { Range: "bytes=0-9" },
    });
    expect(ranged.status).toBe(206);
    expect(ranged.headers.get("content-range")).toBe(`bytes 0-9/${size}`);
    expect((await ranged.arrayBuffer()).byteLength).toBe(10);
  });

  it("names each track of a collection snapshot independently", async () => {
    requireProject();
    const collectionId = await mkCollection("Real Collection Name");
    const first = await mkSharedTrack("Real Track One");
    const second = await mkSharedTrack("Real Track Two");

    for (const [trackNumber, track] of [first, second].entries()) {
      await request("owner", `/collections/${collectionId}/tracks`, {
        method: "POST",
        body: JSON.stringify({
          trackId: track.trackId,
          trackNumber: trackNumber + 1,
        }),
      });
    }

    const { token } = await (
      await request("owner", "/share/snapshot", {
        method: "POST",
        body: JSON.stringify({
          entityType: "collection",
          entityId: collectionId,
          snapshotOverrides: {
            title: "Demos",
            trackAudios: [
              { id: first.trackAudioId, title: "Opener" },
              { id: second.trackAudioId },
            ],
          },
        }),
      })
    ).json();

    const share = await (await request("anonymous", `/share/${token}`)).json();
    expect(share.tracks.map((t: { title: string }) => t.title)).toEqual([
      "Opener",
      "Real Track Two",
    ]);
  });

  it("deletes polymorphic sharelinks and orphan comments when deleting or bulk-deleting collections, tracks, sessions, and projects", async () => {
    requireProject();

    const addComment = async (
      targetType: "collection" | "track" | "session" | "track_audio",
      targetId: number,
      content: string
    ) => {
      const res = await request("owner", "/comments", {
        method: "POST",
        body: JSON.stringify({ targetType, targetId, content }),
      });
      expect(res.status).toBe(201);
    };

    const countComments = async (
      targetType: "collection" | "track" | "session" | "track_audio",
      targetId: number
    ) =>
      (
        await db
          .select({ id: comments.id })
          .from(comments)
          .where(
            and(
              eq(comments.targetType, targetType),
              eq(comments.targetId, targetId)
            )
          )
      ).length;

    const countSharelinks = async (
      entityType: "collection" | "track",
      entityId: number
    ) =>
      (
        await db
          .select({ id: sharelinks.id })
          .from(sharelinks)
          .where(
            and(
              eq(sharelinks.entityType, entityType),
              eq(sharelinks.entityId, entityId)
            )
          )
      ).length;

    // 1. Single collection delete invalidates snapshot sharelink across all guest endpoints and cleans comments.
    const collectionId = await mkCollection("Doomed Collection");
    const sharedTrack = await mkSharedTrack("Snapshot Track");
    const cover = await uploadImage("doomed-cover.jpeg");
    await db
      .update(tracks)
      .set({ image: cover.assetPath })
      .where(eq(tracks.id, sharedTrack.trackId));
    await request("owner", `/collections/${collectionId}/tracks`, {
      method: "POST",
      body: JSON.stringify({ trackId: sharedTrack.trackId, trackNumber: 1 }),
    });
    const collSnapRes = await request("owner", "/share/snapshot", {
      method: "POST",
      body: JSON.stringify({
        entityType: "collection",
        entityId: collectionId,
        snapshotOverrides: {
          title: "Frozen Coll",
          trackAudios: [{ id: sharedTrack.trackAudioId }],
        },
      }),
    });
    expect(collSnapRes.status).toBe(201);
    const { token: collToken } = (await collSnapRes.json()) as {
      token: string;
    };
    await addComment("collection", collectionId, "Collection note");

    expect(
      (
        await request("owner", `/collections/${collectionId}`, {
          method: "DELETE",
        })
      ).status
    ).toBe(204);
    expect((await request("anonymous", `/share/${collToken}`)).status).toBe(
      404
    );
    expect(
      (
        await request(
          "anonymous",
          `/share/${collToken}/stream?id=${sharedTrack.trackAudioId}`
        )
      ).status
    ).toBe(404);
    expect(
      (
        await request(
          "anonymous",
          `/share/${collToken}/cover/${sharedTrack.trackAudioId}`
        )
      ).status
    ).toBe(404);
    expect(
      (
        await request(
          "anonymous",
          `/share/${collToken}/comments?id=${sharedTrack.trackAudioId}`
        )
      ).status
    ).toBe(404);
    expect(await countSharelinks("collection", collectionId)).toBe(0);
    expect(await countComments("collection", collectionId)).toBe(0);

    // 2. Bulk collection delete invalidates snapshot sharelink and cleans comments.
    const bulkCollId = await mkCollection("Bulk Doomed Collection");
    await request("owner", `/collections/${bulkCollId}/tracks`, {
      method: "POST",
      body: JSON.stringify({ trackId: sharedTrack.trackId, trackNumber: 1 }),
    });
    const bulkCollSnap = await (
      await request("owner", "/share/snapshot", {
        method: "POST",
        body: JSON.stringify({
          entityType: "collection",
          entityId: bulkCollId,
          snapshotOverrides: {
            title: "Bulk Frozen",
            trackAudios: [{ id: sharedTrack.trackAudioId }],
          },
        }),
      })
    ).json();
    await addComment("collection", bulkCollId, "Bulk collection note");
    const bulkCollDel = await request("owner", "/collections/bulk", {
      method: "DELETE",
      body: JSON.stringify({
        projectId: suite.projectId,
        selection: { ids: [bulkCollId] },
      }),
    });
    expect(bulkCollDel.status).toBe(200);
    expect(
      (await request("anonymous", `/share/${bulkCollSnap.token}`)).status
    ).toBe(404);
    expect(await countSharelinks("collection", bulkCollId)).toBe(0);
    expect(await countComments("collection", bulkCollId)).toBe(0);

    // 3. Single and bulk track deletes clean sharelinks, track comments, and track_audio comments.
    const t1 = await mkSharedTrack("Doomed Track 1");
    const t1Share = await mkShare(t1.trackId);
    await addComment("track", t1.trackId, "Track 1 note");
    await addComment("track_audio", t1.trackAudioId, "Track 1 audio note");
    expect(
      (await request("owner", `/tracks/${t1.trackId}`, { method: "DELETE" }))
        .status
    ).toBe(204);
    expect((await request("anonymous", `/share/${t1Share.token}`)).status).toBe(
      404
    );
    expect(await countSharelinks("track", t1.trackId)).toBe(0);
    expect(await countComments("track", t1.trackId)).toBe(0);
    expect(await countComments("track_audio", t1.trackAudioId)).toBe(0);

    const t2 = await mkSharedTrack("Doomed Track 2");
    const t2Share = await mkShare(t2.trackId);
    await addComment("track", t2.trackId, "Track 2 note");
    await addComment("track_audio", t2.trackAudioId, "Track 2 audio note");
    expect(
      (
        await request("owner", "/tracks/bulk", {
          method: "DELETE",
          body: JSON.stringify({
            projectId: suite.projectId,
            selection: { ids: [t2.trackId] },
          }),
        })
      ).status
    ).toBe(200);
    expect((await request("anonymous", `/share/${t2Share.token}`)).status).toBe(
      404
    );
    expect(await countSharelinks("track", t2.trackId)).toBe(0);
    expect(await countComments("track", t2.trackId)).toBe(0);
    expect(await countComments("track_audio", t2.trackAudioId)).toBe(0);

    // 4. Single and bulk session deletes clean session comments.
    const { id: s1 } = await mkSession({ name: "Doomed Session 1" });
    const { id: s2 } = await mkSession({ name: "Doomed Session 2" });
    await addComment("session", s1, "Session 1 note");
    await addComment("session", s2, "Session 2 note");
    expect(
      (await request("owner", `/sessions/${s1}`, { method: "DELETE" })).status
    ).toBe(204);
    expect(await countComments("session", s1)).toBe(0);
    expect(
      (
        await request("owner", "/sessions/bulk", {
          method: "DELETE",
          body: JSON.stringify({
            projectId: suite.projectId,
            selection: { ids: [s2] },
          }),
        })
      ).status
    ).toBe(200);
    expect(await countComments("session", s2)).toBe(0);

    // 5. Project delete cleans sharelinks for its tracks and collections.
    const doomed = await throwawayProject("Doomed Share Project");
    const asDoomedOwner = (path: string, init?: RequestInit) =>
      requestAs(doomed.owner, path, init);
    const projTrackRes = await asDoomedOwner("/tracks", {
      method: "POST",
      body: JSON.stringify({ title: "Project Track", projectId: doomed.id }),
    });
    expect(projTrackRes.status).toBe(201);
    const projTrackId = (await projTrackRes.json()).id as number;
    const projCollRes = await asDoomedOwner("/collections", {
      method: "POST",
      body: JSON.stringify({ title: "Project Coll", projectId: doomed.id }),
    });
    expect(projCollRes.status).toBe(201);
    const projCollId = (await projCollRes.json()).id as number;
    const projAsset = await uploadTypedAsset(
      "proj-track.jpeg",
      "image/jpeg",
      await testImage(),
      doomed.owner.cookie,
      doomed.id
    );
    const [projAudio] = await db
      .insert(trackAudios)
      .values({
        trackId: projTrackId,
        assetId: projAsset.id,
        version: 1,
        isPrimary: true,
      })
      .returning({ id: trackAudios.id });
    await asDoomedOwner(`/collections/${projCollId}/tracks`, {
      method: "POST",
      body: JSON.stringify({ trackId: projTrackId, trackNumber: 1 }),
    });
    const projTrackShare = await (
      await asDoomedOwner("/share/connected", {
        method: "POST",
        body: JSON.stringify({ entityType: "track", entityId: projTrackId }),
      })
    ).json();
    const projCollShare = await (
      await asDoomedOwner("/share/snapshot", {
        method: "POST",
        body: JSON.stringify({
          entityType: "collection",
          entityId: projCollId,
          snapshotOverrides: {
            title: "Project Coll Snap",
            trackAudios: [{ id: projAudio!.id }],
          },
        }),
      })
    ).json();

    expect(
      (await asDoomedOwner(`/projects/${doomed.id}`, { method: "DELETE" }))
        .status
    ).toBe(204);
    expect(
      (await request("anonymous", `/share/${projTrackShare.token}`)).status
    ).toBe(404);
    expect(
      (await request("anonymous", `/share/${projCollShare.token}`)).status
    ).toBe(404);
    expect(await countSharelinks("track", projTrackId)).toBe(0);
    expect(await countSharelinks("collection", projCollId)).toBe(0);
  });
});

describe("share links under the project's sharing policy", () => {
  it("fills an omitted expiry, comment privacy and downloads from the project's defaults", async () => {
    requireProject();
    const { trackId } = await mkSharedTrack("Defaulted Share");

    const { token } = await withProjectPolicyForTest(
      suite.projectId,
      {
        sharing: {
          shareExpiresDays: 10,
          shareCommentPrivacy: "private",
          shareDownloads: true,
        },
      },
      () => mkShare(trackId)
    );

    const [row] = await db
      .select()
      .from(sharelinks)
      .where(eq(sharelinks.token, token));
    expect(row!.isCommentsPrivate).toBe(true);
    expect(row!.isDownloadsEnabled).toBe(true);
    const lifetime = row!.expiresAt.getTime() - Date.now();
    expect(lifetime).toBeGreaterThan(10 * 24 * 60 * 60 * 1000 - 60_000);
    expect(lifetime).toBeLessThanOrEqual(10 * 24 * 60 * 60 * 1000);
  });

  it("keeps the expiry, privacy and downloads a request names", async () => {
    requireProject();
    const { trackId } = await mkSharedTrack("Named Share");
    const expiresAt = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000);

    const { token } = await withProjectPolicyForTest(
      suite.projectId,
      {
        sharing: {
          shareExpiresDays: 10,
          shareCommentPrivacy: "private",
          shareDownloads: true,
        },
      },
      () =>
        mkShare(trackId, {
          expiresAt: expiresAt.toISOString(),
          privateComments: false,
          downloadsEnabled: false,
        })
    );

    const [row] = await db
      .select()
      .from(sharelinks)
      .where(eq(sharelinks.token, token));
    expect(row!.isCommentsPrivate).toBe(false);
    expect(row!.isDownloadsEnabled).toBe(false);
    expect(row!.expiresAt.getTime()).toBe(expiresAt.getTime());
  });

  it("refuses a new comment 403 while guest comments are off, and leaves reading, editing and deleting alone", async () => {
    requireProject();
    const { trackId, trackAudioId } = await mkSharedTrack("Closed Comments");
    const { token } = await mkShare(trackId);
    const guest = await signInAsGuest();
    const post = (content: string) =>
      app.request(`${baseUrl}/share/${token}/comments`, {
        method: "POST",
        headers: cookieHeaders(guest),
        body: JSON.stringify({ trackAudioId, content }),
      });

    const earlier = await post("Written while comments were on");
    expect(earlier.status).toBe(201);
    const comment = (await earlier.json()) as { id: number };

    await withProjectPolicyForTest(
      suite.projectId,
      { sharing: { guestComments: false } },
      async () => {
        const refused = await post("Written after they closed");
        expect(refused.status).toBe(403);

        const thread = await request(
          "anonymous",
          `/share/${token}/comments?id=${trackAudioId}`
        );
        expect(thread.status).toBe(200);
        expect(
          ((await thread.json()) as { id: number }[]).map((c) => c.id)
        ).toEqual([comment.id]);

        const edited = await app.request(
          `${baseUrl}/share/${token}/comments/${comment.id}`,
          {
            method: "PATCH",
            headers: cookieHeaders(guest),
            body: JSON.stringify({ content: "Edited after they closed" }),
          }
        );
        expect(edited.status).toBe(200);

        const removed = await app.request(
          `${baseUrl}/share/${token}/comments/${comment.id}`,
          { method: "DELETE", headers: cookieHeaders(guest) }
        );
        expect(removed.status).toBe(204);
      }
    );
  });
});

describe("share guests and the render fields", () => {
  it("shows a guest neither the pin nor the bounce link of a version", async () => {
    requireProject();
    const { trackId, trackAudioId } = await mkSharedTrack("Guest Fields");
    const { token } = await mkShare(trackId);

    const read = await request("anonymous", `/share/${token}`);
    expect(read.status).toBe(200);
    const share = await read.json();
    const guestSees = share.tracks[0].trackAudio;
    expect(guestSees.id).toBe(trackAudioId);
    expect("primaryPinned" in guestSees).toBe(false);
    expect("bouncedFromSaveId" in guestSees).toBe(false);
  });

  it("serves audioPeaks only on GET /:token and avoids lazy JSONB reads on stream, cover, comments, and editor list routes", async () => {
    requireProject();
    const collectionId = await mkCollection("Targeted Projections Album");
    const coverImage = await uploadImage("proj-cover.jpeg");

    const peaks = Array.from({ length: 1500 }, (_, i) =>
      Number(((i % 100) / 100).toFixed(3))
    );
    const lazyPayload = {
      audioPeaks: peaks,
      ltas: { hz: [80, 500, 4000], db: [-10, -6, -14] },
      sections: [{ startMs: 0, endMs: 12000, group: "A" }],
      loudnessCurve: [-14, null, -12],
      correlationCurve: [0.8, 0.9],
      clipping: [{ binIndex: 0, samples: 1, over: false }],
      pitchTrack: [220, 440, 0],
      bandEnvelope: { hopMs: 50, bands: 5, data: "AAAAAA==" },
    };

    const audioIds: number[] = [];
    for (let i = 1; i <= 3; i++) {
      const trackId = await mkTrack(`Heavy Track ${i}`);
      await db
        .update(tracks)
        .set({ image: coverImage.assetPath })
        .where(eq(tracks.id, trackId));
      const asset = await uploadAsset(`heavy-${i}.jpeg`);
      const [audio] = await db
        .insert(trackAudios)
        .values({
          trackId,
          assetId: asset.id,
          version: 1,
          isPrimary: true,
          ...lazyPayload,
        })
        .returning({ id: trackAudios.id });
      await db.insert(collectionTracks).values({
        collectionId,
        trackId,
        trackNumber: i,
      });
      audioIds.push(audio!.id);
    }

    const createConnected = await request("owner", "/share/connected", {
      method: "POST",
      body: JSON.stringify({
        entityType: "collection",
        entityId: collectionId,
      }),
    });
    expect(createConnected.status).toBe(201);
    const connected = (await createConnected.json()) as { token: string };

    const createSnapshot = await request("owner", "/share/snapshot", {
      method: "POST",
      body: JSON.stringify({
        entityType: "collection",
        entityId: collectionId,
      }),
    });
    expect(createSnapshot.status).toBe(201);
    const snapshot = (await createSnapshot.json()) as { token: string };

    const sqlCols = getColumns(trackAudios);
    const allLazySql = LAZY_TRACK_AUDIO_COLUMNS.map((k) => sqlCols[k].name);
    const nonPeaksLazySql = LAZY_TRACK_AUDIO_COLUMNS.filter(
      (k) => k !== "audioPeaks"
    ).map((k) => sqlCols[k].name);

    async function captureSql<T>(fn: () => Promise<T> | T) {
      const queries: string[] = [];
      const original = Client.prototype.query;
      Client.prototype.query = function (this: Client, ...args: unknown[]) {
        const first = args[0];
        const text =
          typeof first === "string"
            ? first
            : first && typeof first === "object" && "text" in first
              ? String((first as { text: unknown }).text)
              : "";
        if (text) queries.push(text);
        return (original as (...a: unknown[]) => unknown).apply(this, args);
      } as Client["query"];
      try {
        return { result: await fn(), queries };
      } finally {
        Client.prototype.query = original;
      }
    }

    const targetAudioId = audioIds[1]!;

    // GET /share/:token returns audioPeaks and omits ltas + 6 other blobs.
    const { result: guestRes, queries: guestSql } = await captureSql(() =>
      request("anonymous", `/share/${connected.token}`)
    );
    expect(guestRes.status).toBe(200);
    const guestBodyText = await guestRes.text();
    const guestBody = JSON.parse(guestBodyText) as {
      tracks: { trackAudio: Record<string, unknown> }[];
    };
    expect(guestSql.join("\n")).toContain('"audio_peaks"');
    for (const col of nonPeaksLazySql) {
      expect(guestSql.join("\n")).not.toContain(`"${col}"`);
    }
    expect(guestBody.tracks).toHaveLength(3);
    expect(guestBody.tracks[0]!.trackAudio.audioPeaks).toEqual(peaks);
    expect("ltas" in guestBody.tracks[0]!.trackAudio).toBe(false);

    // GET /share/:token/stream (206 Range) selects zero lazy columns and uses a bounded single-track query.
    for (const token of [connected.token, snapshot.token]) {
      const { result: streamRes, queries: streamSql } = await captureSql(() =>
        app.request(`${baseUrl}/share/${token}/stream?id=${targetAudioId}`, {
          headers: { Range: "bytes=0-15" },
        })
      );
      expect(streamRes.status).toBe(206);
      const streamTrackQueries = streamSql.filter(
        (q) =>
          q.includes('"track_audios"') ||
          q.includes('"sharelink_snapshot_track_audios"')
      );
      expect(streamTrackQueries).toHaveLength(1);
      expect(streamTrackQueries[0]!.toLowerCase()).toContain("limit");
      for (const col of allLazySql) {
        expect(streamSql.join("\n")).not.toContain(`"${col}"`);
      }

      // GET /share/:token/cover/:id selects zero lazy columns and uses a bounded single-track query.
      const { result: coverRes, queries: coverSql } = await captureSql(() =>
        request("anonymous", `/share/${token}/cover/${targetAudioId}?w=64`)
      );
      expect(coverRes.status).toBe(200);
      const coverTrackQueries = coverSql.filter(
        (q) =>
          q.includes('"track_audios"') ||
          q.includes('"sharelink_snapshot_track_audios"')
      );
      expect(coverTrackQueries).toHaveLength(1);
      expect(coverTrackQueries[0]!.toLowerCase()).toContain("limit");
      for (const col of allLazySql) {
        expect(coverSql.join("\n")).not.toContain(`"${col}"`);
      }

      // GET /share/:token/comments selects zero lazy columns.
      const { result: commentsRes, queries: commentsSql } = await captureSql(
        () =>
          request("anonymous", `/share/${token}/comments?id=${targetAudioId}`)
      );
      expect(commentsRes.status).toBe(200);
      for (const col of allLazySql) {
        expect(commentsSql.join("\n")).not.toContain(`"${col}"`);
      }
    }

    // GET /share/ (listSharelinks) selects zero lazy columns and omits audioPeaks from response bytes.
    const { result: listRes, queries: listSql } = await captureSql(() =>
      request("owner", `/share?entityType=collection&entityId=${collectionId}`)
    );
    expect(listRes.status).toBe(200);
    const listBodyText = await listRes.text();
    for (const col of allLazySql) {
      expect(listSql.join("\n")).not.toContain(`"${col}"`);
    }
    const listed = JSON.parse(listBodyText) as {
      tracks: {
        id: number;
        title?: string;
        trackAudio: Record<string, unknown>;
      }[];
    }[];
    expect(listed).toHaveLength(2);
    for (const link of listed) {
      expect(link.tracks).toHaveLength(3);
      for (const track of link.tracks) {
        expect("audioPeaks" in track.trackAudio).toBe(false);
        expect("ltas" in track.trackAudio).toBe(false);
        expect(track.trackAudio.id).toBeDefined();
        expect(track.trackAudio.trackId).toBeDefined();
      }
    }
    // Two sharelinks without audioPeaks are far smaller than a single guest sharelink with audioPeaks.
    expect(listBodyText.length).toBeLessThan(guestBodyText.length / 2);
  });
});
