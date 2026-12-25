import { eq } from "drizzle-orm";
import { describe, expect, it } from "bun:test";
import { app } from "../app.js";
import { db } from "../db/index.js";
import { reassignGuestComments } from "../db/queries/guests.js";
import type { FeedbackThread } from "../db/queries/feedback.js";
import { assets } from "../db/schema/assets.js";
import { users } from "../db/schema/auth.js";
import { comments } from "../db/schema/comments.js";
import { members } from "../db/schema/projects.js";
import { trackAudios, tracks } from "../db/schema/tracks.js";
import {
  baseUrl,
  cookieHeaders,
  setupSuite,
  signInAsGuest,
  signUpAndSignIn,
} from "../test/fixtures.js";

const suite = setupSuite("Feedback");
const { owner, editor, viewer, requireProject, request, requestAs, mkTrack } =
  suite;

type Caller = "owner" | "editor" | "viewer";
type Comment = {
  id: number;
  unread: boolean;
  fromGuest: boolean;
  via: string | null;
  mentions: { id: string; name: string }[];
  user: { name: string } | null;
  replies: Comment[];
};

async function mkVersion(trackId: number, version: number): Promise<number> {
  const [asset] = await db
    .insert(assets)
    .values({
      name: `v${version}.wav`,
      type: "audio/wav",
      size: 0,
      assetPath: `./static/assets/feedback-${trackId}-${version}.wav`,
      projectId: suite.projectId,
    })
    .returning({ id: assets.id });
  const [row] = await db
    .insert(trackAudios)
    .values({ trackId, assetId: asset!.id, version, isPrimary: version === 1 })
    .returning({ id: trackAudios.id });
  return row!.id;
}

async function say(
  caller: Caller,
  body: {
    targetType: string;
    targetId: number;
    content: string;
    positionMs?: number;
    parentId?: number;
  }
): Promise<Comment> {
  const res = await request(caller, "/comments", {
    method: "POST",
    body: JSON.stringify(body),
  });
  expect(res.status).toBe(201);
  return res.json();
}

const onTrack = (targetId: number, content: string, parentId?: number) => ({
  targetType: "track",
  targetId,
  content,
  parentId,
});

async function feedback(
  caller: Caller,
  query = ""
): Promise<{ threads: FeedbackThread[]; total: number }> {
  const res = await request(
    caller,
    `/projects/${suite.projectId}/feedback${query}`
  );
  expect(res.status).toBe(200);
  return res.json();
}

async function summary(caller: Caller) {
  const res = await request(
    caller,
    `/projects/${suite.projectId}/feedback/summary`
  );
  expect(res.status).toBe(200);
  return (await res.json()) as {
    open: number;
    unread: number;
    mentions: number;
    newestUnreadId: number | null;
    unreadOn: { type: string; id: number; unread: number }[];
  };
}

const markRead = (caller: Caller, body: object) =>
  request(caller, `/projects/${suite.projectId}/feedback/read`, {
    method: "POST",
    body: JSON.stringify(body),
  });

const unreadOn = async (caller: Caller, trackId: number) =>
  (await summary(caller)).unreadOn.find(
    (row) => row.type === "track" && row.id === trackId
  )?.unread ?? 0;

async function mkShare(trackId: number, label?: string) {
  const res = await request("owner", "/share/connected", {
    method: "POST",
    body: JSON.stringify({
      entityType: "track",
      entityId: trackId,
      label,
      description: "Everyone reads this",
    }),
  });
  expect(res.status).toBe(201);
  return (await res.json()).token as string;
}

async function sayThroughLink(
  cookie: string,
  token: string,
  body: { trackAudioId: number; content: string; positionMs?: number }
): Promise<Comment> {
  const res = await app.request(`${baseUrl}/share/${token}/comments`, {
    method: "POST",
    headers: cookieHeaders(cookie),
    body: JSON.stringify(body),
  });
  expect(res.status).toBe(201);
  return res.json();
}

describe("unread comments", () => {
  it("are unread to everyone but their author until each has seen them", async () => {
    requireProject();
    const trackId = await mkTrack("Unread Track");
    const note = await say("editor", onTrack(trackId, "Too loud"));
    expect(note.unread).toBe(false);
    expect(await unreadOn("editor", trackId)).toBe(0);
    expect(await unreadOn("owner", trackId)).toBe(1);
    expect(await unreadOn("viewer", trackId)).toBe(1);

    // A viewer may mark what they have read, and only for themselves.
    expect((await markRead("viewer", { ids: [note.id] })).status).toBe(204);
    expect((await markRead("viewer", { ids: [note.id] })).status).toBe(204);
    expect(await unreadOn("viewer", trackId)).toBe(0);
    expect(await unreadOn("owner", trackId)).toBe(1);

    const read = async (caller: Caller): Promise<Comment[]> =>
      (await request(caller, `/comments/track/${trackId}`)).json();
    expect((await read("owner"))[0]!.unread).toBe(true);
    expect((await read("viewer"))[0]!.unread).toBe(false);
  });

  it("leave out what was said before the reader joined", async () => {
    requireProject();
    const trackId = await mkTrack("Backlog Track");
    await say("owner", onTrack(trackId, "Old news"));

    const late = await signUpAndSignIn("Late Joiner");
    await db.insert(members).values({
      userId: late.userId,
      projectId: suite.projectId,
      role: "viewer",
    });
    const before = await requestAs(
      late,
      `/projects/${suite.projectId}/feedback/summary`
    );
    expect((await before.json()).unread).toBe(0);

    await say("owner", onTrack(trackId, "Fresh"));
    const after = await requestAs(
      late,
      `/projects/${suite.projectId}/feedback/summary`
    );
    expect((await after.json()).unread).toBe(1);
  });

  it("are counted project by project for someone in several", async () => {
    requireProject();
    const trackId = await mkTrack("Here Track");
    const note = await say("editor", onTrack(trackId, "Here"));
    // Joined after the comment, so its date must not count for this project.
    const elsewhere = await suite.throwawayProject("Elsewhere");
    await db.insert(members).values({
      userId: owner.userId,
      projectId: elsewhere.id,
      role: "viewer",
    });
    expect(await unreadOn("owner", trackId)).toBe(1);
    const thread = (await (
      await request("owner", `/comments/track/${trackId}`)
    ).json()) as Comment[];
    expect(thread[0]!.unread).toBe(true);
    const listed = (await feedback("owner", "?show=unread")).threads.find(
      (row) => row.id === note.id
    );
    expect(listed?.unreadCount).toBe(1);
  });

  it("marks everything up to a comment, and not what came after it", async () => {
    requireProject();
    const trackId = await mkTrack("Catch Up Track");
    await say("editor", onTrack(trackId, "One"));
    const { newestUnreadId } = await summary("owner");
    await say("editor", onTrack(trackId, "Two"));

    expect((await markRead("owner", { through: newestUnreadId })).status).toBe(
      204
    );
    expect((await summary("owner")).unread).toBe(1);
    expect(await unreadOn("owner", trackId)).toBe(1);
  });

  it("are counted on the projects list", async () => {
    requireProject();
    const trackId = await mkTrack("Projects List Track");
    await say("editor", onTrack(trackId, "Hello"));
    const res = await request("owner", "/me/projects");
    const project = (
      (await res.json()) as { id: number; unreadComments: number }[]
    ).find((row) => row.id === suite.projectId)!;
    expect(project.unreadComments).toBe((await summary("owner")).unread);
    expect(project.unreadComments).toBeGreaterThan(0);
  });

  it("are not reachable from outside the project", async () => {
    requireProject();
    for (const path of ["feedback", "feedback/summary"]) {
      const res = await request(
        "outsider",
        `/projects/${suite.projectId}/${path}`
      );
      expect(res.status).toBe(404);
    }
  });
});

describe("open feedback", () => {
  it("lists unresolved threads with their version and time, a track's together", async () => {
    requireProject();
    const trackId = await mkTrack("Open Track");
    const v1 = await mkVersion(trackId, 1);
    const v2 = await mkVersion(trackId, 2);
    const onOld = await say("editor", {
      targetType: "track_audio",
      targetId: v1,
      content: "Vocal is late",
      positionMs: 74_000,
    });
    const other = await mkTrack("Another Open Track");
    await say("editor", onTrack(other, "Elsewhere"));
    const song = await say("editor", onTrack(trackId, "Love it"));
    const onNew = await say("editor", {
      targetType: "track_audio",
      targetId: v2,
      content: "Better",
      positionMs: 5_000,
    });
    const reply = await say("viewer", {
      targetType: "track_audio",
      targetId: v1,
      content: "Agreed",
      parentId: onOld.id,
    });

    const { threads } = await feedback("owner");
    const mine = threads.filter((thread) => thread.about.id === trackId);
    expect(mine.map((thread) => thread.id)).toEqual([
      onNew.id,
      onOld.id,
      song.id,
    ]);
    // Newest first between tracks, and never interleaved.
    expect(threads.slice(0, 4).map((thread) => thread.about.id)).toEqual([
      trackId,
      trackId,
      trackId,
      other,
    ]);
    expect(mine[1]).toMatchObject({
      about: { type: "track", id: trackId, name: "Open Track" },
      version: 1,
      positionMs: 74_000,
      replyCount: 1,
      unreadCount: 2,
      firstUnreadId: onOld.id,
    });
    expect(mine[2]!.version).toBeNull();

    await request("owner", `/comments/${onOld.id}/resolve`, { method: "POST" });
    const open = await feedback("owner");
    expect(open.threads.map((thread) => thread.id)).not.toContain(onOld.id);

    // Resolved, but the reply in it was never read: still among the unread.
    await markRead("owner", { ids: [onOld.id] });
    const unread = await feedback("owner", "?show=unread");
    expect(
      unread.threads.find((thread) => thread.id === onOld.id)
    ).toMatchObject({ unreadCount: 1, firstUnreadId: reply.id });
  });

  it("leaves out archived things, and brings them back with them", async () => {
    requireProject();
    const trackId = await mkTrack("Shelved Track");
    const audioId = await mkVersion(trackId, 1);
    const note = await say("editor", {
      targetType: "track_audio",
      targetId: audioId,
      content: "Shelve this?",
    });
    const listed = async () =>
      (await feedback("owner")).threads.some((thread) => thread.id === note.id);
    const before = await summary("owner");
    expect(await listed()).toBe(true);

    await db
      .update(tracks)
      .set({ archivedAt: new Date() })
      .where(eq(tracks.id, trackId));
    expect(await listed()).toBe(false);
    const after = await summary("owner");
    expect(after.open).toBe(before.open - 1);
    expect(after.unread).toBe(before.unread - 1);

    await db
      .update(tracks)
      .set({ archivedAt: null })
      .where(eq(tracks.id, trackId));
    expect(await listed()).toBe(true);
  });

  it("pages, with the total on every page", async () => {
    requireProject();
    const first = await feedback("owner", "?limit=1");
    expect(first.threads).toHaveLength(1);
    const next = await feedback("owner", "?limit=1&offset=1");
    expect(next.threads[0]!.id).not.toBe(first.threads[0]!.id);
    expect(next.total).toBe(first.total);
    const past = await feedback("owner", `?offset=${first.total}`);
    expect(past).toEqual({ threads: [], total: first.total });
  });

  it("counts on the tracks table and on each version", async () => {
    requireProject();
    const trackId = await mkTrack("Counted Track");
    const audioId = await mkVersion(trackId, 1);
    const note = await say("editor", {
      targetType: "track_audio",
      targetId: audioId,
      content: "One",
    });
    await say("editor", onTrack(trackId, "Two"));
    await say(
      "owner",
      onTrack(
        trackId,
        "Not a thread",
        (await say("editor", onTrack(trackId, "Three"))).id
      )
    );

    const page = async (query: string) =>
      (
        await request(
          "owner",
          `/projects/${suite.projectId}/tracks/paginated?pageSize=200${query}`
        )
      ).json() as Promise<{
        rows: { id: number; openComments: number }[];
        facets: { openComments: Record<string, number> };
        rowCount: number;
      }>;
    const open = await page("&openComments=true");
    expect(open.rows.find((row) => row.id === trackId)!.openComments).toBe(3);
    expect(open.rows.every((row) => row.openComments > 0)).toBe(true);
    expect(open.facets.openComments.true).toBe(open.rowCount);

    const quiet = await mkTrack("Nothing Said");
    const none = await page("&openComments=false");
    expect(none.rows.map((row) => row.id)).toContain(quiet);
    expect(none.rows.map((row) => row.id)).not.toContain(trackId);

    const versions = async () =>
      (await (await request("owner", `/tracks/${trackId}/audios`)).json()) as {
        openComments: number;
      }[];
    expect((await versions())[0]!.openComments).toBe(1);
    await request("owner", `/comments/${note.id}/resolve`, { method: "POST" });
    expect((await versions())[0]!.openComments).toBe(0);
  });

  it("reads a track's threads across its versions in one go", async () => {
    requireProject();
    const trackId = await mkTrack("Whole Track");
    const v1 = await mkVersion(trackId, 1);
    await mkVersion(trackId, 2);
    const song = await say("editor", onTrack(trackId, "Song"));
    const old = await say("editor", {
      targetType: "track_audio",
      targetId: v1,
      content: "On v1",
    });
    const read = async (query: string): Promise<Comment[]> =>
      (await request("owner", `/comments/track/${trackId}${query}`)).json();
    expect((await read("")).map((c) => c.id)).toEqual([song.id]);
    expect((await read("?versions=true")).map((c) => c.id).sort()).toEqual(
      [song.id, old.id].sort()
    );
  });
});

describe("guests", () => {
  it("are marked wherever the project reads their comment, and logged as activity", async () => {
    requireProject();
    const trackId = await mkTrack("Shared Track");
    const audioId = await mkVersion(trackId, 1);
    const token = await mkShare(trackId, "For mastering");
    const guest = await signInAsGuest();
    const note = await sayThroughLink(guest, token, {
      trackAudioId: audioId,
      content: "Hi @Feedback Owner",
      positionMs: 42_000,
    });
    // Nothing of the team's own goes back to the guest.
    expect(note).toMatchObject({
      fromGuest: true,
      via: null,
      mentions: [],
      unread: false,
    });

    const thread = (await (
      await request("owner", `/comments/track_audio/${audioId}`)
    ).json()) as Comment[];
    expect(thread[0]).toMatchObject({
      fromGuest: true,
      via: "For mastering",
      unread: true,
    });
    expect((await feedback("owner")).threads[0]).toMatchObject({
      id: note.id,
      fromGuest: true,
      via: "For mastering",
      mentionsViewer: false,
    });

    const activity = (await (
      await request(
        "owner",
        `/projects/${suite.projectId}/activity?entityType=track&entityId=${trackId}`
      )
    ).json()) as {
      action: string;
      comment: object | null;
      commentId: number;
    }[];
    expect(activity.find((row) => row.commentId === note.id)).toMatchObject({
      action: "commented",
      comment: { positionMs: 42_000, version: 1, fromGuest: true },
    });
  });

  it("stay marked once they register, and a member on a link is no guest", async () => {
    requireProject();
    const trackId = await mkTrack("Registering Track");
    const audioId = await mkVersion(trackId, 1);
    const token = await mkShare(trackId);
    const guest = await signInAsGuest();
    const note = await sayThroughLink(guest, token, {
      trackAudioId: audioId,
      content: "From a guest",
    });
    const [row] = await db
      .select({ userId: comments.userId })
      .from(comments)
      .where(eq(comments.id, note.id));
    const account = await signUpAndSignIn("Feedback Owner Too");
    await reassignGuestComments(row!.userId!, account.userId);
    await db.delete(users).where(eq(users.id, row!.userId!));

    // Someone with an account who is not in the project is a guest here too.
    const stranger = await sayThroughLink(account.cookie, token, {
      trackAudioId: audioId,
      content: "From an account outside the project",
    });
    const member = await sayThroughLink(editor.cookie, token, {
      trackAudioId: audioId,
      content: "From the team",
    });

    const thread = (await (
      await request("owner", `/comments/track_audio/${audioId}`)
    ).json()) as Comment[];
    const guestOf = (id: number) =>
      thread.find((comment) => comment.id === id)!.fromGuest;
    expect(guestOf(note.id)).toBe(true);
    expect(guestOf(stranger.id)).toBe(true);
    expect(guestOf(member.id)).toBe(false);

    const activity = (await (
      await request(
        "owner",
        `/projects/${suite.projectId}/activity?entityType=track&entityId=${trackId}`
      )
    ).json()) as { commentId: number; user: { name: string } | null }[];
    expect(
      activity.find((entry) => entry.commentId === note.id)!.user?.name
    ).toBe("Feedback Owner Too");
  });

  it("cannot be claimed through the members' own route", async () => {
    requireProject();
    const trackId = await mkTrack("Forged Track");
    const res = await request("owner", "/comments", {
      method: "POST",
      body: JSON.stringify({
        ...onTrack(trackId, "Forged"),
        fromGuest: true,
        sharelinkId: 1,
      }),
    });
    if (res.status === 201) expect((await res.json()).fromGuest).toBe(false);
    else expect(res.status).toBe(400);
  });
});

describe("mentions", () => {
  it("tell the member named, and tell them again when an edit adds them", async () => {
    requireProject();
    const trackId = await mkTrack("Mention Track");
    const note = await say(
      "editor",
      onTrack(trackId, `@${owner.name.toUpperCase()} have a listen`)
    );
    expect(note.mentions).toEqual([{ id: owner.userId, name: owner.name }]);
    const threadFor = async (caller: Caller) =>
      (await feedback(caller, "?show=unread")).threads.find(
        (thread) => thread.id === note.id
      );
    expect((await threadFor("owner"))?.mentionsViewer).toBe(true);
    expect((await threadFor("viewer"))?.mentionsViewer).toBe(false);
    expect((await summary("owner")).mentions).toBeGreaterThan(0);

    await markRead("viewer", { ids: [note.id] });
    expect(await threadFor("viewer")).toBeUndefined();
    const edited = await request("editor", `/comments/${note.id}`, {
      method: "PATCH",
      body: JSON.stringify({ content: `@${viewer.name} have a listen` }),
    });
    expect((await edited.json()).mentions).toEqual([
      { id: viewer.userId, name: viewer.name },
    ]);
    expect((await threadFor("viewer"))?.mentionsViewer).toBe(true);
    expect((await threadFor("owner"))?.mentionsViewer).toBe(false);
  });
});
