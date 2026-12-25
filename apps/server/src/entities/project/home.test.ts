import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "bun:test";
import { db } from "../../db/index.js";
import {
  lastVisitEnd,
  recordVisit,
  VISIT_GAP_MS,
} from "../../db/queries/project-visits.js";
import { activity } from "../../db/schema/activity.js";
import { assets } from "../../db/schema/assets.js";
import { comments } from "../../db/schema/comments.js";
import { projectVisits } from "../../db/schema/project-visits.js";
import { saves } from "../../db/schema/saves.js";
import { sessions } from "../../db/schema/sessions.js";
import { trackAudios, tracks } from "../../db/schema/tracks.js";
import { DAY_MS, HOUR_MS } from "../../lib/duration.js";
import { setupSuite } from "../../test/fixtures.js";
import type { getProjectToday } from "./queries.js";

const suite = setupSuite("Project home");
const { owner, editor, viewer, request, mkTrack, mkSession, mkCollection } =
  suite;

const ago = (ms: number) => new Date(Date.now() - ms);

type Jsonify<T> = T extends Date
  ? string
  : T extends object
    ? { [K in keyof T]: Jsonify<T[K]> }
    : T;
type Today = Jsonify<Awaited<ReturnType<typeof getProjectToday>>>;

async function readHome(caller: "viewer" | "editor" | "owner" = "viewer") {
  const res = await request(caller, `/projects/${suite.projectId}/today`);
  expect(res.status).toBe(200);
  return (await res.json()) as Today;
}

async function addVersion(
  trackId: number,
  version: number,
  at: Date,
  file: { by?: string; lastModified?: Date } = {}
) {
  const [asset] = await db
    .insert(assets)
    .values({
      name: `v${version}.wav`,
      type: "audio/wav",
      size: 0,
      assetPath: `./static/assets/home-${trackId}-${version}-${crypto.randomUUID()}.wav`,
      projectId: suite.projectId,
      createdByUser: file.by ?? null,
      localFileUpdatedAt: file.lastModified ?? null,
    })
    .returning({ id: assets.id });
  await db
    .insert(trackAudios)
    .values({ trackId, assetId: asset!.id, version, createdAt: at });
}

const addSave = (sessionId: number, at: Date) =>
  db.insert(saves).values({
    sessionId,
    projectId: suite.projectId,
    fileUpdatedAt: at,
    source: "scan",
  });

beforeEach(async () => {
  suite.requireProject();
  const { projectId } = suite;
  await db.delete(sessions).where(eq(sessions.projectId, projectId));
  await db.delete(tracks).where(eq(tracks.projectId, projectId));
  await db.delete(comments).where(eq(comments.projectId, projectId));
  await db.delete(projectVisits).where(eq(projectVisits.projectId, projectId));
  await db.delete(activity).where(eq(activity.projectId, projectId));
});

describe("what is new since a member was last here", () => {
  const T0 = new Date("2026-03-02T09:00:00.000Z");
  const at = (ms: number) => new Date(T0.getTime() + ms);
  const visit = (time: Date, who = viewer) =>
    recordVisit(who.userId, suite.projectId, time);
  const since = (time: Date, who = viewer) =>
    lastVisitEnd(who.userId, suite.projectId, time);

  it("has no last visit on the first, however often it is refreshed", async () => {
    expect(await since(T0)).toBeNull();
    await visit(T0);
    await visit(at(HOUR_MS));
    expect(await since(at(2 * HOUR_MS))).toBeNull();
  });

  it("keeps what was new through a refresh, a second tab and a short absence", async () => {
    await visit(T0);
    const back = at(DAY_MS);
    // Shown before the visit is noted, and the same after it is.
    expect(await since(back)).toEqual(T0);
    await visit(back);
    expect(await since(back)).toEqual(T0);
    await visit(new Date(back.getTime() + VISIT_GAP_MS / 2));
    await visit(new Date(back.getTime() + VISIT_GAP_MS));
    expect(await since(new Date(back.getTime() + VISIT_GAP_MS))).toEqual(T0);
  });

  it("counts from the last thing seen once a visit has ended", async () => {
    await visit(T0);
    await visit(at(HOUR_MS));
    expect(await since(at(DAY_MS))).toEqual(at(HOUR_MS));
  });

  it("keeps everything new for someone who had only seen the project empty", async () => {
    // An empty home notes the time the project was created, however often it is
    // opened, so the first thing to land is news weeks later too.
    await visit(T0);
    await visit(T0);
    expect(await since(at(20 * DAY_MS))).toEqual(T0);
    await visit(at(20 * DAY_MS));
    expect(await since(at(20 * DAY_MS + HOUR_MS))).toEqual(T0);
  });

  it("is not moved by an old read, such as a page the router kept", async () => {
    await visit(at(DAY_MS));
    await visit(T0);
    expect(await since(at(2 * DAY_MS))).toEqual(at(DAY_MS));
  });

  it("belongs to one person", async () => {
    await visit(T0);
    expect(await since(at(DAY_MS), editor)).toBeNull();
  });

  it("is noted by any member, and by nobody else", async () => {
    const body = JSON.stringify({ readAt: Date.now() });
    const put = (caller: "viewer" | "outsider") =>
      request(caller, `/me/visits/${suite.projectId}`, { method: "PUT", body });
    expect((await put("viewer")).status).toBe(204);
    expect((await put("outsider")).status).toBe(404);
  });

  it("decides what the home lists as new, and reading the home does not move it", async () => {
    const before = await mkTrack("Heard already");
    const after = await mkTrack("Landed since");
    await addVersion(before, 1, ago(3 * DAY_MS));
    await addVersion(after, 1, ago(DAY_MS));

    const first = await readHome();
    expect(first.sinceLastVisit).toBe(false);
    expect(first.renders.map((r) => r.trackId)).toEqual([after, before]);

    await visit(ago(2 * DAY_MS));
    for (let i = 0; i < 2; i++) {
      const home = await readHome();
      expect(home.sinceLastVisit).toBe(true);
      expect(home.renders.map((r) => r.trackId)).toEqual([after]);
    }
  });
});

describe("the new list", () => {
  it("gives each track one row with who added its newest version, and lists the rest on request", async () => {
    const busy = await mkTrack("Busy");
    for (let v = 1; v <= 14; v++) {
      await addVersion(busy, v, ago(HOUR_MS * (20 - v)), { by: editor.userId });
    }
    const other = await mkTrack("Other");
    await addVersion(other, 1, ago(30 * HOUR_MS));

    const home = await readHome();
    expect(home.renders.map((r) => [r.trackId, r.versions.length])).toEqual([
      [busy, 14],
      [other, 1],
    ]);
    expect(home.renders[0]).toMatchObject({
      version: 14,
      addedBy: { id: editor.userId, name: editor.name },
    });
    expect(home.renders[1]!.addedBy).toBeNull();
    expect(home.counts).toMatchObject({ renders: 15, renderedTracks: 2 });

    const all = await request(
      "viewer",
      `/projects/${suite.projectId}/new-versions?since=${ago(25 * HOUR_MS).getTime()}`
    );
    expect(all.status).toBe(200);
    const rows = (await all.json()) as { trackId: number }[];
    expect(rows.map((r) => r.trackId)).toEqual([busy]);
  });

  it("lists other people's open comments, placing one on a version on its track", async () => {
    const track = await mkTrack("Commented");
    await addVersion(track, 1, ago(HOUR_MS));
    const [version] = await db
      .select({ id: trackAudios.id })
      .from(trackAudios)
      .where(eq(trackAudios.trackId, track));
    const comment = (
      values: Partial<typeof comments.$inferInsert> & { content: string }
    ) => ({
      targetType: "track" as const,
      targetId: track,
      projectId: suite.projectId,
      userId: owner.userId,
      createdAt: ago(HOUR_MS),
      ...values,
    });
    await db.insert(comments).values([
      comment({
        content: "Too loud here",
        targetType: "track_audio",
        targetId: version!.id,
        positionMs: 62_000,
      }),
      comment({ content: "Mine", userId: viewer.userId }),
      comment({ content: "Dealt with", resolvedAt: new Date() }),
      comment({ content: "Long ago", createdAt: ago(30 * DAY_MS) }),
    ]);

    const home = await readHome();
    expect(home.comments).toEqual([
      expect.objectContaining({
        excerpt: "Too loud here",
        positionMs: 62_000,
        version: 1,
        user: { name: owner.name },
        fromGuest: false,
        entityType: "track",
        entityId: track,
        entityName: "Commented",
      }),
    ]);
    expect(home.counts.comments).toBe(1);
  });
});

describe("what to carry on with", () => {
  it("lists the last worked-on tracks and loose sets with the set saved last", async () => {
    const collection = await mkCollection("Longshore");
    const saved = await mkTrack("Saved");
    await request("owner", `/collections/${collection}/tracks`, {
      method: "POST",
      body: JSON.stringify({ trackId: saved }),
    });
    const old = await mkSession({ trackId: saved, name: "Old set" });
    const live = await mkSession({ trackId: saved, name: "Live set" });
    await addSave(old.id, ago(5 * DAY_MS));
    await addSave(live.id, ago(2 * DAY_MS));

    const loose = await mkSession({ name: "Loose idea" });
    await addSave(loose.id, ago(3 * DAY_MS));

    const bounced = await mkTrack("Bounced");
    await addVersion(bounced, 1, ago(DAY_MS));
    await mkTrack("Only a title");

    const home = await readHome();
    expect(
      home.recentWork.map((w) => [w.kind, w.title, w.lastSave?.sessionName])
    ).toEqual([
      ["track", "Bounced", undefined],
      ["track", "Saved", "Live set"],
      ["session", "Loose idea", "Loose idea"],
    ]);
    expect(home.recentWork[1]!.collection).toBe("Longshore");
    expect(home.lastSave).toMatchObject({ sessionId: live.id });
  });
});

describe("gone quiet after an import", () => {
  it("dates an imported track by its files, not by the day it came in", async () => {
    const longAgo = ago(400 * DAY_MS);
    const fromAudio = await mkTrack("Old bounce");
    await addVersion(fromAudio, 1, new Date(), { lastModified: longAgo });
    const fromSet = await mkTrack("Old set");
    const set = await mkSession({ trackId: fromSet });
    await addSave(set.id, longAgo);
    // Nothing to date it by but the day it was added.
    await mkTrack("New idea");
    const edited = await mkTrack("Edited since");
    await addVersion(edited, 1, longAgo);
    await db
      .update(tracks)
      .set({ createdAt: longAgo, updatedAt: new Date() })
      .where(eq(tracks.id, edited));

    const { quiet } = await readHome();
    expect(quiet.tracks.map((t) => t.id).sort((a, b) => a - b)).toEqual([
      fromAudio,
      fromSet,
    ]);
    for (const track of quiet.tracks) {
      expect(new Date(track.lastTouchedAt)).toEqual(longAgo);
    }
  });
});

describe("GET /projects/:id/feed", () => {
  type Entry = {
    kind: "change" | "work";
    id?: number;
    action?: string;
    entityType: string;
    entityId: number;
    entityName: string | null;
    day?: string;
    saves?: number;
    versions?: number[];
    addedBy?: string[];
  };
  type Feed = {
    entries: Entry[];
    names: Record<string, string>;
    next: string | null;
  };

  async function feed(query: Record<string, string | number> = {}) {
    const params = new URLSearchParams(
      Object.entries(query).map(([k, v]) => [k, String(v)])
    );
    const res = await request(
      "viewer",
      `/projects/${suite.projectId}/feed?${params}`
    );
    expect(res.status).toBe(200);
    return (await res.json()) as Feed;
  }

  const log = (
    values: Partial<typeof activity.$inferInsert> & { entityId: number }
  ) =>
    db.insert(activity).values({
      projectId: suite.projectId,
      entityType: "track",
      userId: owner.userId,
      action: "created",
      ...values,
    });

  it("puts a day's saves and versions on a track into one entry", async () => {
    const track = await mkTrack("Low Tide");
    const loose = await mkSession({ name: "Loose" });
    await db.delete(activity).where(eq(activity.projectId, suite.projectId));
    const set = await mkSession({ trackId: track });
    await db.delete(activity).where(eq(activity.projectId, suite.projectId));
    // 22:00 to 01:00 in Sydney: two evenings there, one day in UTC.
    const evening = Date.UTC(2026, 2, 10, 11);
    for (let i = 0; i < 4; i++) {
      await addSave(set.id, new Date(evening + i * HOUR_MS));
    }
    await addVersion(track, 9, new Date(evening + 90 * 60_000), {
      by: editor.userId,
    });
    await addSave(loose.id, new Date(evening - DAY_MS));

    const utc = await feed();
    expect(utc.next).toBeNull();
    expect(utc.entries).toEqual([
      expect.objectContaining({
        kind: "work",
        entityType: "track",
        entityId: track,
        entityName: "Low Tide",
        saves: 4,
        versions: [9],
        addedBy: [editor.name],
        createdAt: new Date(evening + 3 * HOUR_MS).toISOString(),
      }),
      expect.objectContaining({
        entityType: "session",
        entityName: "Loose",
        saves: 1,
        versions: [],
      }),
    ]);

    const sydney = await feed({
      tz: "Australia/Sydney",
      entityType: "track",
      entityId: track,
    });
    expect(sydney.entries.map((e) => [e.day, e.saves])).toEqual([
      ["2026-03-11", 2],
      ["2026-03-10", 2],
    ]);
  });

  it("counts a version added once, and shows one removed", async () => {
    const track = await mkTrack("Linked Once");
    const asset = await suite.uploadAsset("linked-once.wav");
    await db.delete(activity).where(eq(activity.projectId, suite.projectId));
    const linked = (await (
      await request("owner", `/tracks/${track}/audios`, {
        method: "POST",
        body: JSON.stringify({ assetIds: [asset.id] }),
      })
    ).json()) as { audios: { id: number }[] };
    const mine = () => feed({ entityType: "track", entityId: track });
    expect((await mine()).entries.map((e) => [e.kind, e.versions])).toEqual([
      ["work", [1]],
    ]);

    await request("owner", `/track-audios/${linked.audios[0]!.id}`, {
      method: "DELETE",
    });
    expect((await mine()).entries).toEqual([
      expect.objectContaining({
        kind: "change",
        action: "updated",
        changes: { versions: { from: ["v1 linked-once.wav"], to: null } },
      }),
    ]);
  });

  it("pages to the end without a gap or a repeat, across entries at one instant", async () => {
    const at = new Date("2026-03-05T12:00:00.000Z");
    const ids: number[] = [];
    for (let i = 0; i < 4; i++) ids.push(await mkTrack(`Track ${i}`));
    await db.delete(activity).where(eq(activity.projectId, suite.projectId));
    await log({ entityId: ids[0]!, createdAt: new Date(at.getTime() + 1) });
    await db.insert(activity).values(
      ids.map((entityId) => ({
        projectId: suite.projectId,
        entityType: "track" as const,
        entityId,
        action: "archived" as const,
        createdAt: at,
      }))
    );
    for (const id of ids) await addVersion(id, 1, at);
    await log({ entityId: ids[0]!, createdAt: new Date(at.getTime() - 1) });

    const whole = await feed({ limit: 100 });
    expect(whole.entries).toHaveLength(10);
    const paged: Entry[] = [];
    let before: string | null = null;
    do {
      const page: Feed = await feed({ limit: 3, ...(before && { before }) });
      paged.push(...page.entries);
      before = page.next;
    } while (before);
    expect(paged).toEqual(whole.entries);
  });

  it("narrows to one kind before it pages", async () => {
    const track = await mkTrack("Narrow");
    await db.delete(activity).where(eq(activity.projectId, suite.projectId));
    await log({ entityId: track, action: "deleted", createdAt: ago(DAY_MS) });
    for (let i = 0; i < 5; i++) await log({ entityId: track });
    await addVersion(track, 1, new Date());

    const deleted = await feed({ kind: "deleted", limit: 2 });
    expect(deleted.entries.map((e) => e.action)).toEqual(["deleted"]);
    const work = await feed({ kind: "work", limit: 2 });
    expect(work.entries.map((e) => e.kind)).toEqual(["work"]);
  });

  it("names the ids in a change, except those gone or out of the reader's reach", async () => {
    const target = await mkTrack("Harbour");
    const set = await mkSession({ name: "Set" });
    const elsewhere = await suite.throwawayProject("Elsewhere");
    await db.delete(activity).where(eq(activity.projectId, suite.projectId));
    await log({
      entityType: "session",
      entityId: set.id,
      action: "updated",
      changes: {
        trackId: { from: 2_000_000_000, to: target },
        projectId: { from: elsewhere.id, to: suite.projectId },
      },
    });
    await log({
      entityType: "project",
      entityId: suite.projectId,
      action: "updated",
      changes: { owner: { from: owner.userId, to: "gone" } },
    });

    const { names } = await feed();
    expect(names).toEqual({
      [`track:${target}`]: "Harbour",
      [`project:${suite.projectId}`]: expect.any(String),
      [`user:${owner.userId}`]: owner.name,
    });
  });

  it("refuses a cursor or a zone it did not give out", async () => {
    for (const query of ["before=yesterday", "tz=Mars/Olympus"]) {
      const res = await request(
        "viewer",
        `/projects/${suite.projectId}/feed?${query}`
      );
      expect(res.status).toBe(400);
    }
    await suite.expectAccess("GET", `/projects/${suite.projectId}/feed`, {
      viewer: 200,
    });
  });
});
