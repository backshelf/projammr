import { describe, expect, it } from "bun:test";
import { eq } from "drizzle-orm";
import { db } from "../../db/index.js";
import { bulkSelectionSchema } from "../../db/queries/pagination.js";
import { withProjectPolicyForTest } from "../../db/queries/project-policy.js";
import { recordRevisions } from "../../db/queries/saves.js";
import { saves } from "../../db/schema/saves.js";
import { sessions } from "../../db/schema/sessions.js";
import { tracks } from "../../db/schema/tracks.js";
import { setupSuite } from "../../test/fixtures.js";
import { holdTransaction } from "../../test/held-transaction.js";
import {
  bulkMoveSessions,
  selectSessionIds,
  updateSession,
} from "./queries.js";

const suite = setupSuite("Session");
const {
  requireProject,
  request,
  expectAccess,
  mkTrack,
  mkSession,
  uploadAsset,
} = suite;

/** A sample as the detail reports it with no bytes held by the hub. */
const unheld = <S extends object>(sample: S, otherSessions = 0) => ({
  ...sample,
  held: false,
  object: null,
  otherSessions,
});

describe("sessions", () => {
  it("matches a search term's underscore literally, not as a wildcard", async () => {
    requireProject();
    await mkSession({ name: "esc_ses literal" });
    await mkSession({ name: "escXses wildcard" });

    const res = await request(
      "owner",
      `/projects/${suite.projectId}/sessions/paginated?q=esc_ses`
    );
    expect(res.status).toBe(200);
    const page = (await res.json()) as {
      rows: { name: string }[];
      rowCount: number;
    };
    expect(page.rows.map((r) => r.name)).toEqual(["esc_ses literal"]);
    expect(page.rowCount).toBe(1);
  });

  it("creates, reads, updates, deletes a session with DAW metadata, fingerprint, saveCount, and ignores notesText", async () => {
    requireProject();
    const stamp = Date.now();
    const created = await request("owner", "/sessions", {
      method: "POST",
      body: JSON.stringify({
        name: "Metadata Session",
        daw: "ableton",
        projectId: suite.projectId,
        notesText: "hand-written notes text",
        fingerprint: `512:${stamp}-first`,
        tempo: "128.5",
        timeSignature: "4/4",
        rootNote: "A♯",
        scale: "major",
        tracksCount: 12,
        scenesCount: 4,
        dawVersion: "Ableton Live 12.4.2",
      }),
    });
    expect(created.status).toBe(201);
    const session = await created.json();
    expect(session).toMatchObject({
      name: "Metadata Session",
      notesText: null,
      tempo: "128.5",
      rootNote: "A#",
      scale: "Major",
      tracksCount: 12,
    });

    await recordRevisions([
      {
        sessionId: session.id,
        projectId: suite.projectId,
        fileUpdatedAt: new Date(Date.UTC(2026, 6, 1, 10, 0, 0)),
        source: "scan",
      },
      {
        sessionId: session.id,
        projectId: suite.projectId,
        fileUpdatedAt: new Date(Date.UTC(2026, 6, 2, 10, 0, 0)),
        source: "scan",
      },
    ]);
    const fetched = await (
      await request("viewer", `/sessions/${session.id}`)
    ).json();
    expect(fetched.saveCount).toBe(2);

    const patched = await request("owner", `/sessions/${session.id}`, {
      method: "PATCH",
      body: JSON.stringify({
        name: "Patched",
        tracksCount: 15,
        fingerprint: `512:${stamp}-second`,
      }),
    });
    expect(patched.status).toBe(200);
    expect(await patched.json()).toMatchObject({
      name: "Patched",
      tracksCount: 15,
      timeSignature: "4/4",
      fingerprint: `512:${stamp}-second`,
    });

    // Rejects invalid rootNote pitch.
    expect(
      (
        await request("owner", `/sessions/${session.id}`, {
          method: "PATCH",
          body: JSON.stringify({ rootNote: "X" }),
        })
      ).status
    ).toBe(400);

    expect(
      (await request("owner", `/sessions/${session.id}`, { method: "DELETE" }))
        .status
    ).toBe(204);
  });

  describe("samples", () => {
    const kick = {
      path: "/samples/kick.wav",
      kind: "project",
      status: "present",
    } as const;
    const snare = {
      path: "/samples/snare.wav",
      kind: "library",
      status: "unknown",
    } as const;
    const hat = {
      path: "/samples/hat.wav",
      kind: "outside",
      status: "missing",
    } as const;

    const detail = async (id: number) =>
      (await request("owner", `/sessions/${id}`)).json();
    const patch = (id: number, body: object) =>
      request("owner", `/sessions/${id}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      });

    it("round-trips, preserves, and clears samples while omitting them from paginated listings", async () => {
      requireProject();
      const created = await request("owner", "/sessions", {
        method: "POST",
        body: JSON.stringify({
          name: "Sampled Session",
          daw: "ableton",
          projectId: suite.projectId,
          samples: [kick, snare],
        }),
      });
      expect(created.status).toBe(201);
      const session = await created.json();
      expect(session).not.toHaveProperty("samples");
      expect((await detail(session.id)).samples).toEqual(
        [kick, snare].map((s) => unheld(s))
      );

      // Unrelated patch keeps samples; replacement updates; null empties.
      await patch(session.id, { tempo: "140" });
      expect((await detail(session.id)).samples).toEqual(
        [kick, snare].map((s) => unheld(s))
      );
      await patch(session.id, { samples: [hat] });
      expect((await detail(session.id)).samples).toEqual([unheld(hat)]);

      const page = (await (
        await request(
          "owner",
          `/projects/${suite.projectId}/sessions/paginated`
        )
      ).json()) as { rows: Record<string, unknown>[] };
      const row = page.rows.find((r) => r.id === session.id);
      expect(row).not.toHaveProperty("samples");
      expect(row).not.toHaveProperty("samplePaths");

      await patch(session.id, { samples: null });
      expect((await detail(session.id)).samples).toEqual([]);
    });

    it("refuses more than 500 samples and unknown sample kinds", async () => {
      requireProject();
      const session = await mkSession({ name: "Bad Samples", daw: "manual" });
      const tooMany = Array.from({ length: 501 }, (_, i) => ({
        ...kick,
        path: `/samples/${i}.wav`,
      }));
      expect((await patch(session.id, { samples: tooMany })).status).toBe(400);
      expect(
        (
          await patch(session.id, {
            samples: [{ ...kick, kind: "elsewhere" }],
          })
        ).status
      ).toBe(400);
    });

    it("embeds per-sample otherSessions reuse counts scoped to the session's project", async () => {
      requireProject();
      const s1 = await mkSession({ name: "Shared 1", daw: "ableton" });
      const s2 = await mkSession({ name: "Shared 2", daw: "ableton" });
      const s3 = await mkSession({ name: "Shared 3", daw: "ableton" });

      const sharedKick = { ...kick, path: "/samples/shared-kick.wav" };
      const sharedSnare = { ...snare, path: "/samples/shared-snare.wav" };
      const uniqueHat = { ...hat, path: "/samples/unique-hat.wav" };

      await patch(s1.id, { samples: [sharedKick, sharedSnare, uniqueHat] });
      await patch(s2.id, { samples: [sharedKick, sharedSnare] });
      await patch(s3.id, { samples: [sharedKick] });

      expect((await detail(s1.id)).samples).toEqual([
        unheld(sharedKick, 2),
        unheld(sharedSnare, 1),
        unheld(uniqueHat, 0),
      ]);

      // Removing a sample from another session reduces the count immediately.
      await patch(s2.id, { samples: null });
      expect((await detail(s1.id)).samples).toEqual([
        unheld(sharedKick, 1),
        unheld(sharedSnare, 0),
        unheld(uniqueHat, 0),
      ]);
    });
  });

  it("round-trips parsed session structure on detail and omits it from listings", async () => {
    requireProject();
    const structure = {
      tracks: [
        { kind: "audio", name: "2 VOCALS", devices: ["Reverb", "Serum 2"] },
      ],
      clips: { audio: 12, midi: 4 },
    };
    const created = await (
      await request("owner", "/sessions", {
        method: "POST",
        body: JSON.stringify({
          name: "Structured Session",
          daw: "ableton",
          projectId: suite.projectId,
          structure,
        }),
      })
    ).json();
    expect(
      (await (await request("owner", `/sessions/${created.id}`)).json())
        .structure
    ).toEqual(structure);

    const page = await (
      await request(
        "owner",
        `/projects/${suite.projectId}/sessions/paginated?limit=50`
      )
    ).json();
    expect(page.rows[0]).not.toHaveProperty("structure");
  });

  it("409s duplicate attachments and duplicate local filepaths", async () => {
    requireProject();
    const session = await mkSession({ name: "Twice Attached Session" });
    const asset = await uploadAsset("session-attachment-twice.jpeg");
    const attach = () =>
      request("owner", `/sessions/${session.id}/attachments`, {
        method: "POST",
        body: JSON.stringify({ assetId: asset.id }),
      });
    expect((await attach()).status).toBe(201);
    expect((await attach()).status).toBe(409);

    const localFilepath = `/tmp/duplicate-${Date.now()}.als`;
    const create = () =>
      request("owner", "/sessions", {
        method: "POST",
        body: JSON.stringify({
          name: "Filepath Claim",
          daw: "ableton",
          projectId: suite.projectId,
          localFilepath,
        }),
      });
    expect((await create()).status).toBe(201);
    expect((await create()).status).toBe(409);
  });

  it("gates session endpoints by role", async () => {
    requireProject();
    const session = await mkSession({ name: "Gated Session" });
    const asset = await uploadAsset("session-gate.jpeg");

    await expectAccess("GET", `/sessions/${session.id}`, { viewer: 200 });

    await expectAccess(
      "POST",
      "/sessions",
      { viewer: 403, editor: 201 },
      { name: "Editor Session", daw: "ableton", projectId: suite.projectId }
    );
    await expectAccess(
      "PATCH",
      `/sessions/${session.id}`,
      { viewer: 403, editor: 200 },
      { name: "Editor Renamed Session" }
    );
    await expectAccess(
      "POST",
      `/sessions/${session.id}/attachments`,
      { viewer: 403, editor: 201 },
      { assetId: asset.id }
    );

    await expectAccess("DELETE", `/sessions/${session.id}`, {
      viewer: 403,
      editor: 204,
    });
  });
});

describe("session detail", () => {
  it("names the attached files that are versions of its track", async () => {
    requireProject();
    const trackId = await mkTrack("Session Versions Track");
    const session = await mkSession({ trackId });
    const bounce = await uploadAsset("session-bounce.wav");
    const loose = await uploadAsset("session-stem.wav");
    for (const { id } of [bounce, loose]) {
      await request("owner", `/sessions/${session.id}/attachments`, {
        method: "POST",
        body: JSON.stringify({ assetId: id }),
      });
    }
    await request("owner", `/tracks/${trackId}/audios`, {
      method: "POST",
      body: JSON.stringify({ assetIds: [bounce.id] }),
    });

    const detail = await (
      await request("viewer", `/sessions/${session.id}`)
    ).json();
    expect(detail.attachments).toHaveLength(2);
    expect(detail.trackVersions).toEqual([{ assetId: bounce.id, version: 1 }]);
  });
});

describe("sessions list: archived tracks and saves", () => {
  type Row = {
    id: number;
    name: string;
    archived: boolean;
    lastSaveAt: string | null;
    saveCount: number;
  };
  type Page = {
    rows: Row[];
    rowCount: number;
    facets: Record<string, Record<string, number>>;
  };

  /**
   * Four sessions named `ArchList …`: two saves on a live track's session, one
   * save on an unlinked one, an unlinked one never saved, and one save on an
   * archived track's session.
   */
  async function mkFixture() {
    const liveTrack = await mkTrack("ArchList Live Track");
    const archivedTrack = await mkTrack("ArchList Archived Track");
    await db
      .update(tracks)
      .set({ archivedAt: new Date() })
      .where(eq(tracks.id, archivedTrack));
    const live = await mkSession({ name: "ArchList live", trackId: liveTrack });
    const saved = await mkSession({ name: "ArchList saved unlinked" });
    const never = await mkSession({ name: "ArchList never saved" });
    const archived = await mkSession({
      name: "ArchList archived",
      trackId: archivedTrack,
    });
    const save = (sessionId: number, at: string) => ({
      sessionId,
      projectId: suite.projectId,
      fileUpdatedAt: new Date(at),
      source: "scan" as const,
    });
    await db
      .insert(saves)
      .values([
        save(live.id, "2026-01-01T00:00:00.000Z"),
        save(live.id, "2026-03-01T00:00:00.000Z"),
        save(saved.id, "2026-02-01T00:00:00.000Z"),
        save(archived.id, "2026-04-01T00:00:00.000Z"),
      ]);
    return { liveTrack, archivedTrack, live, saved, never, archived };
  }
  let fixture: ReturnType<typeof mkFixture> | undefined;
  const seed = () => (fixture ??= mkFixture());

  const page = async (params = ""): Promise<Page> => {
    const res = await request(
      "owner",
      `/projects/${suite.projectId}/sessions/paginated?q=ArchList&${params}`
    );
    expect(res.status).toBe(200);
    return (await res.json()) as Page;
  };
  const ids = (p: Page) => p.rows.map((r) => r.id);

  it("filters archived tracks by default, only, include, and explicit track, and rejects bogus scope", async () => {
    requireProject();
    const f = await seed();

    const def = await page();
    expect(ids(def).sort((x, y) => x - y)).toEqual(
      [f.live.id, f.saved.id, f.never.id].sort((x, y) => x - y)
    );
    expect(def.facets.track).toEqual({ [f.liveTrack]: 1 });

    const only = await page("archived=only");
    expect(ids(only)).toEqual([f.archived.id]);
    expect(only.rows[0]!.archived).toBe(true);

    const inc = await page("archived=include");
    expect(inc.rowCount).toBe(4);

    expect(ids(await page(`track=${f.archivedTrack}`))).toEqual([
      f.archived.id,
    ]);
    expect((await page(`track=${f.liveTrack}&archived=only`)).rowCount).toBe(0);

    expect(
      (
        await request(
          "owner",
          `/projects/${suite.projectId}/sessions/paginated?archived=bogus`
        )
      ).status
    ).toBe(400);
  });

  it("reaches a named archived track's sessions from an all-matching selection", async () => {
    requireProject();
    const f = await seed();
    const all = (params: Record<string, string>) =>
      selectSessionIds(
        suite.projectId,
        bulkSelectionSchema.parse({ all: true, ...params })
      );

    expect(
      await all({ q: "ArchList", track: String(f.archivedTrack) })
    ).toEqual([f.archived.id]);
    expect(await all({ q: "ArchList" })).not.toContain(f.archived.id);
  });

  it("carries and sorts by newest save and save count (never-saved last)", async () => {
    requireProject();
    const f = await seed();

    const byId = new Map((await page()).rows.map((r) => [r.id, r]));
    expect(byId.get(f.live.id)).toMatchObject({
      lastSaveAt: "2026-03-01T00:00:00.000Z",
      saveCount: 2,
    });
    expect(byId.get(f.never.id)).toMatchObject({
      lastSaveAt: null,
      saveCount: 0,
    });

    expect(ids(await page("sort=lastSaveAt.asc"))).toEqual([
      f.saved.id,
      f.live.id,
      f.never.id,
    ]);
    expect(ids(await page("sort=lastSaveAt.desc"))).toEqual([
      f.live.id,
      f.saved.id,
      f.never.id,
    ]);
    expect(ids(await page("sort=saveCount.desc"))).toEqual([
      f.live.id,
      f.saved.id,
      f.never.id,
    ]);
  });

  it("lists the most recently worked on first by default", async () => {
    requireProject();
    const older = await mkSession({ name: "RecentList older" });
    const newer = await mkSession({ name: "RecentList newer" });
    await db
      .update(sessions)
      .set({ updatedAt: new Date("2026-01-01T00:00:00.000Z") })
      .where(eq(sessions.id, older.id));
    await db
      .update(sessions)
      .set({ updatedAt: new Date("2026-01-02T00:00:00.000Z") })
      .where(eq(sessions.id, newer.id));
    const list = async () =>
      (await (
        await request(
          "owner",
          `/projects/${suite.projectId}/sessions/paginated?q=RecentList`
        )
      ).json()) as Page;
    expect(ids(await list())).toEqual([newer.id, older.id]);

    await db.insert(saves).values({
      sessionId: older.id,
      projectId: suite.projectId,
      fileUpdatedAt: new Date("2026-01-03T00:00:00.000Z"),
      source: "scan",
    });
    const after = await list();
    expect(ids(after)).toEqual([older.id, newer.id]);
    expect(after.rows[0]).toMatchObject({
      lastActivityAt: "2026-01-03T00:00:00.000Z",
    });
  });
});

describe("session create under the project's defaults", () => {
  const newSessionMain = { defaults: { newSessionMain: true } };

  const isMain = async (id: number) =>
    (
      (await (await request("owner", `/sessions/${id}`)).json()) as {
        main: boolean;
      }
    ).main;

  it("makes a new linked session the track's main, taking over from the one before", async () => {
    requireProject();
    const trackId = await mkTrack("Main By Default");
    const before = await mkSession({ trackId, main: true });

    const created = await withProjectPolicyForTest(
      suite.projectId,
      newSessionMain,
      () => mkSession({ trackId, name: "Takes Over" })
    );

    expect(created.main).toBe(true);
    expect(await isMain(before.id)).toBe(false);
  });

  it("keeps main off when the body says so, and leaves an unlinked session alone", async () => {
    requireProject();
    const trackId = await mkTrack("Named Not Main");
    const before = await mkSession({ trackId, main: true });

    const [named, unlinked] = await withProjectPolicyForTest(
      suite.projectId,
      newSessionMain,
      async () => [
        await mkSession({ trackId, name: "Not Main", main: false }),
        await mkSession({ name: "No Track" }),
      ]
    );

    expect(named!.main).toBe(false);
    expect(unlinked!.main).toBe(false);
    expect(await isMain(before.id)).toBe(true);
  });

  it("makes a track's first session its main whatever the policy says", async () => {
    requireProject();
    const trackId = await mkTrack("First Set Is Main");

    const first = await mkSession({ trackId, name: "By Hand", daw: "manual" });
    const second = await mkSession({ trackId, name: "Second" });
    const named = await mkSession({
      trackId: await mkTrack("Named Not Main Alone"),
      main: false,
    });

    expect([first.main, second.main, named.main]).toEqual([true, false, false]);
  });

  it("leaves a new linked session off main under the default policy", async () => {
    requireProject();
    const trackId = await mkTrack("Main Off By Default");
    const before = await mkSession({ trackId, main: true });

    const created = await mkSession({ trackId, name: "Stays Aside" });

    expect(created.main).toBe(false);
    expect(await isMain(before.id)).toBe(true);
  });
});

describe("session inbox triage, unassigned filter, and main promotion", () => {
  it("accepts and clears inboxDismissedAt as an ISO string on PATCH /sessions/:id", async () => {
    requireProject();
    const session = await mkSession({ name: "Inbox Dismiss" });
    const stamp = "2026-11-28T08:00:00.000Z";

    const dismissed = await request("editor", `/sessions/${session.id}`, {
      method: "PATCH",
      body: JSON.stringify({ inboxDismissedAt: stamp }),
    });
    expect(dismissed.status).toBe(200);
    expect((await dismissed.json()).inboxDismissedAt).toBe(stamp);

    const restored = await request("editor", `/sessions/${session.id}`, {
      method: "PATCH",
      body: JSON.stringify({ inboxDismissedAt: null }),
    });
    expect(restored.status).toBe(200);
    expect((await restored.json()).inboxDismissedAt).toBeNull();

    const invalid = await request("editor", `/sessions/${session.id}`, {
      method: "PATCH",
      body: JSON.stringify({ inboxDismissedAt: "not-a-date" }),
    });
    expect(invalid.status).toBe(400);
  });

  it("filters paginated sessions by unassigned=true and unassigned=false", async () => {
    requireProject();
    const trackId = await mkTrack("Filter Unassigned Track");
    const linked = await mkSession({
      name: "UnassignedFilter Linked",
      trackId,
    });
    const orphan = await mkSession({ name: "UnassignedFilter Orphan" });

    const onlyUnassigned = (await (
      await request(
        "viewer",
        `/projects/${suite.projectId}/sessions/paginated?q=UnassignedFilter&unassigned=true`
      )
    ).json()) as { rows: { id: number }[]; rowCount: number };
    expect(onlyUnassigned.rows.map((r) => r.id)).toEqual([orphan.id]);
    expect(onlyUnassigned.rowCount).toBe(1);

    const onlyAssigned = (await (
      await request(
        "viewer",
        `/projects/${suite.projectId}/sessions/paginated?q=UnassignedFilter&unassigned=false`
      )
    ).json()) as { rows: { id: number }[]; rowCount: number };
    expect(onlyAssigned.rows.map((r) => r.id)).toEqual([linked.id]);
    expect(onlyAssigned.rowCount).toBe(1);
  });

  it("clears prior main session when PATCH sets { trackId, main: true }", async () => {
    requireProject();
    const trackId = await mkTrack("Patch Main Track");
    const oldMain = await mkSession({
      trackId,
      main: true,
      name: "Old Main",
    });
    const incoming = await mkSession({ name: "Incoming Main" });

    const res = await request("editor", `/sessions/${incoming.id}`, {
      method: "PATCH",
      body: JSON.stringify({ trackId, main: true }),
    });
    expect(res.status).toBe(200);
    const updated = await res.json();
    expect(updated.trackId).toBe(trackId);
    expect(updated.main).toBe(true);

    const oldAfter = await (
      await request("viewer", `/sessions/${oldMain.id}`)
    ).json();
    expect(oldAfter.main).toBe(false);
  });

  it("clears prior main session when PATCH sets { main: true } without trackId", async () => {
    requireProject();
    const trackId = await mkTrack("Promote Main Track");
    const oldMain = await mkSession({
      trackId,
      main: true,
      name: "Old Main 2",
    });
    const secondary = await mkSession({
      trackId,
      main: false,
      name: "Secondary Session",
    });

    const res = await request("editor", `/sessions/${secondary.id}`, {
      method: "PATCH",
      body: JSON.stringify({ main: true }),
    });
    expect(res.status).toBe(200);
    expect((await res.json()).main).toBe(true);

    const oldAfter = await (
      await request("viewer", `/sessions/${oldMain.id}`)
    ).json();
    expect(oldAfter.main).toBe(false);
  });

  it("locks sessionId and retries when { main: true } promotes an unlinked session concurrently linked to a track", async () => {
    requireProject();
    const trackId = await mkTrack("Concurrent Unlinked Promote Track");
    const oldMain = await mkSession({
      trackId,
      main: true,
      name: "Existing Track Main",
    });
    const unlinked = await mkSession({
      main: false,
      name: "Unlinked Promoted Concurrently",
    });

    const held = await holdTransaction(async (tx) => {
      await tx
        .update(sessions)
        .set({ trackId })
        .where(eq(sessions.id, unlinked.id));
    });

    const promotedPromise = updateSession(unlinked.id, { main: true });
    await held.blocking();
    await held.commit();

    const promoted = await promotedPromise;
    expect(promoted.trackId).toBe(trackId);
    expect(promoted.main).toBe(true);

    const [oldRow] = await db
      .select({ main: sessions.main })
      .from(sessions)
      .where(eq(sessions.id, oldMain.id));
    expect(oldRow?.main).toBe(false);
  });

  it("serializes concurrent { trackId, main: true } promotions on a track with an existing main", async () => {
    requireProject();
    const trackId = await mkTrack("Concurrent Main Race Track");
    const oldMain = await mkSession({
      trackId,
      main: true,
      name: "Prior Main",
    });
    const s1 = await mkSession({ main: false, name: "Racer One" });
    const s2 = await mkSession({ main: false, name: "Racer Two" });

    const held = await holdTransaction(async (tx) => {
      await tx
        .select({ id: sessions.id })
        .from(sessions)
        .where(eq(sessions.id, s1.id))
        .for("update");
    });

    const p1 = updateSession(s1.id, { trackId, main: true });
    await held.blocking();
    const p2 = updateSession(s2.id, { trackId, main: true });
    await held.blocking(2);
    await held.commit();

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1.trackId).toBe(trackId);
    expect(r2.trackId).toBe(trackId);

    const rows = await db
      .select({ id: sessions.id, main: sessions.main })
      .from(sessions)
      .where(eq(sessions.trackId, trackId));
    expect(rows.filter((r) => r.main).map((r) => r.id)).toEqual([s2.id]);
    expect(rows.find((r) => r.id === oldMain.id)?.main).toBe(false);
    expect(rows.find((r) => r.id === s1.id)?.main).toBe(false);
  });

  it("serializes concurrent { trackId, main: true } and { main: true } promotions on a track with no prior main", async () => {
    requireProject();
    const trackId = await mkTrack("Concurrent No-Prior-Main Track");
    const s1 = await mkSession({ main: false, name: "No-Main Racer One" });
    const s2 = await mkSession({ main: false, name: "No-Main Racer Two" });
    const s3 = await mkSession({
      trackId,
      main: false,
      name: "No-Main Racer Three",
    });

    const results = await Promise.all([
      request("editor", `/sessions/${s1.id}`, {
        method: "PATCH",
        body: JSON.stringify({ trackId, main: true }),
      }),
      request("editor", `/sessions/${s2.id}`, {
        method: "PATCH",
        body: JSON.stringify({ trackId, main: true }),
      }),
      request("editor", `/sessions/${s3.id}`, {
        method: "PATCH",
        body: JSON.stringify({ main: true }),
      }),
    ]);
    for (const res of results) {
      expect(res.status).toBe(200);
    }

    const rows = await db
      .select({ id: sessions.id, main: sessions.main })
      .from(sessions)
      .where(eq(sessions.trackId, trackId));
    expect(rows.filter((r) => r.main)).toHaveLength(1);
  });

  it("links an unlinked main: true session without 23505 when { trackId } omits main", async () => {
    requireProject();
    const occupiedTrack = await mkTrack("Occupied Main Track");
    const existingMain = await mkSession({
      trackId: occupiedTrack,
      main: true,
      name: "Occupied Existing Main",
    });
    const unlinkedMainA = await mkSession({
      main: true,
      name: "Unlinked Main A",
    });
    const emptyTrack = await mkTrack("Empty Main Track");
    const unlinkedMainB = await mkSession({
      main: true,
      name: "Unlinked Main B",
    });

    const resA = await request("editor", `/sessions/${unlinkedMainA.id}`, {
      method: "PATCH",
      body: JSON.stringify({ trackId: occupiedTrack }),
    });
    expect(resA.status).toBe(200);
    const bodyA = await resA.json();
    expect(bodyA.trackId).toBe(occupiedTrack);
    expect(bodyA.main).toBe(false);

    const [existingAfter] = await db
      .select({ main: sessions.main })
      .from(sessions)
      .where(eq(sessions.id, existingMain.id));
    expect(existingAfter?.main).toBe(true);

    const resB = await request("editor", `/sessions/${unlinkedMainB.id}`, {
      method: "PATCH",
      body: JSON.stringify({ trackId: emptyTrack }),
    });
    expect(resB.status).toBe(200);
    const bodyB = await resB.json();
    expect(bodyB.trackId).toBe(emptyTrack);
    expect(bodyB.main).toBe(true);
  });

  it("serializes concurrent bulkMoveSessions promotions on a track with an existing main", async () => {
    requireProject();
    const trackId = await mkTrack("Concurrent BulkMove Main Track");
    const oldMain = await mkSession({
      trackId,
      main: true,
      name: "BulkMove Prior Main",
    });
    const s1 = await mkSession({ main: false, name: "BulkMove Racer One" });
    const s2 = await mkSession({ main: false, name: "BulkMove Racer Two" });

    const held = await holdTransaction(async (tx) => {
      await tx
        .select({ id: sessions.id })
        .from(sessions)
        .where(eq(sessions.id, oldMain.id))
        .for("update");
    });

    const p1 = bulkMoveSessions(
      [{ sessionId: s1.id, trackId, main: true }],
      suite.projectId,
      suite.owner.userId
    );
    await held.blocking();
    const p2 = bulkMoveSessions(
      [{ sessionId: s2.id, trackId, main: true }],
      suite.projectId,
      suite.owner.userId
    );
    await held.blocking(2);
    await held.commit();

    await Promise.all([p1, p2]);

    const rows = await db
      .select({ id: sessions.id, main: sessions.main })
      .from(sessions)
      .where(eq(sessions.trackId, trackId));
    expect(rows.filter((r) => r.main)).toHaveLength(1);
    expect(rows.find((r) => r.id === oldMain.id)?.main).toBe(false);
  });
});
