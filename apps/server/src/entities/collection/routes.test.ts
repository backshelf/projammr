import { eq } from "drizzle-orm";
import { describe, expect, it } from "bun:test";
import { db } from "../../db/index.js";
import { withProjectPolicyForTest } from "../../db/queries/project-policy.js";
import { collections, collectionTracks } from "../../db/schema/collections.js";
import { saves } from "../../db/schema/saves.js";
import { trackAudios, tracks } from "../../db/schema/tracks.js";
import { setupSuite } from "../../test/fixtures.js";

const suite = setupSuite("Collection");
const {
  requireProject,
  request,
  expectAccess,
  mkTrack,
  mkCollection,
  mkSession,
  mkStatus,
  mkPrimaryAudioWithLoudness,
  uploadAsset,
} = suite;

describe("collections", () => {
  it("matches a search term's underscore literally, not as a wildcard", async () => {
    requireProject();
    await mkCollection("esc_col literal");
    await mkCollection("escXcol wildcard");

    const res = await request(
      "owner",
      `/projects/${suite.projectId}/collections/paginated?q=esc_col`
    );
    expect(res.status).toBe(200);
    const page = (await res.json()) as {
      rows: { title: string }[];
      rowCount: number;
    };
    expect(page.rows.map((r) => r.title)).toEqual(["esc_col literal"]);
    expect(page.rowCount).toBe(1);
  });

  it("lists the most recently worked on first, with each one's finished tracks and last save", async () => {
    requireProject();
    const quiet = await mkCollection("colwork quiet");
    const busy = await mkCollection("colwork busy");
    const done = await mkStatus("colwork done", 100);
    const finished = await mkTrack("colwork finished");
    const open = await mkTrack("colwork open");
    for (const [i, trackId] of [finished, open].entries()) {
      await request("owner", `/collections/${busy}/tracks`, {
        method: "POST",
        body: JSON.stringify({ trackId, trackNumber: i + 1 }),
      });
    }
    const past = new Date("2026-01-01T00:00:00.000Z");
    await db
      .update(tracks)
      .set({ updatedAt: past, statusId: done.id })
      .where(eq(tracks.id, finished));
    await db.update(tracks).set({ updatedAt: past }).where(eq(tracks.id, open));
    await db
      .update(collections)
      .set({ updatedAt: past })
      .where(eq(collections.id, busy));
    await db
      .update(collections)
      .set({ updatedAt: new Date("2026-01-02T00:00:00.000Z") })
      .where(eq(collections.id, quiet));

    const list = async (params = "") =>
      (
        (await (
          await request(
            "viewer",
            `/projects/${suite.projectId}/collections/paginated?q=colwork${params}`
          )
        ).json()) as {
          rows: {
            id: number;
            finishedTrackCount: number;
            lastSaveAt: string | null;
            lastActivityAt: string;
          }[];
        }
      ).rows;
    expect((await list()).map((r) => r.id)).toEqual([quiet, busy]);

    const session = await mkSession({ trackId: open });
    await db.insert(saves).values({
      sessionId: session.id,
      projectId: suite.projectId,
      fileUpdatedAt: new Date("2026-01-03T00:00:00.000Z"),
      source: "scan",
    });
    expect(await list()).toMatchObject([
      {
        id: busy,
        finishedTrackCount: 1,
        lastSaveAt: "2026-01-03T00:00:00.000Z",
        lastActivityAt: "2026-01-03T00:00:00.000Z",
      },
      { id: quiet, finishedTrackCount: 0, lastSaveAt: null },
    ]);
    for (const key of ["trackCount", "finishedTrackCount", "lastSaveAt"]) {
      expect((await list(`&sort=${key}.desc`)).map((r) => r.id)).toEqual([
        busy,
        quiet,
      ]);
    }
    expect(
      (await list("&groupBy=status")).map((r) => r.id).sort((a, b) => a - b)
    ).toEqual([quiet, busy]);
  });

  it("creates, reads, updates, deletes a collection and manages its tracks and status", async () => {
    requireProject();
    const collectionId = await mkCollection("CRUD Collection");
    const status = await mkStatus("Collection Status", 40);

    const fetched = await request("viewer", `/collections/${collectionId}`);
    expect(fetched.status).toBe(200);
    expect((await fetched.json()).id).toBe(collectionId);

    const patched = await request("owner", `/collections/${collectionId}`, {
      method: "PATCH",
      body: JSON.stringify({
        title: "Patched Collection",
        statusId: status.id,
      }),
    });
    expect(patched.status).toBe(200);
    expect(await patched.json()).toMatchObject({
      title: "Patched Collection",
      statusId: status.id,
    });

    const trackA = await mkTrack("Coll A");
    const trackB = await mkTrack("Coll B");
    const trackC = await mkTrack("Never Added Track");
    for (const [trackId, trackNumber] of [
      [trackA, 1],
      [trackB, 2],
    ] as const) {
      const res = await request(
        "owner",
        `/collections/${collectionId}/tracks`,
        {
          method: "POST",
          body: JSON.stringify({ trackId, trackNumber }),
        }
      );
      expect(res.status).toBe(200);
    }

    const listedTracks = await request(
      "viewer",
      `/collections/${collectionId}/tracks`
    );
    expect(listedTracks.status).toBe(200);
    expect(await listedTracks.json()).toHaveLength(2);

    const totals = await request(
      "viewer",
      `/collections/${collectionId}/status`
    );
    expect(totals.status).toBe(200);
    const totalsBody = await totals.json();
    expect(totalsBody.totalStatus).toBeTypeOf("number");
    expect(totalsBody.runtimeMs).toBeTypeOf("number");
    expect(totalsBody.runtimeComplete).toBeTypeOf("boolean");
    expect(totalsBody.loudness).toBeNull();
    expect(totalsBody.spectrum).toBeNull();

    expect(
      (
        await request(
          "owner",
          `/collections/${collectionId}/tracks/${trackC}`,
          { method: "DELETE" }
        )
      ).status
    ).toBe(404);

    expect(
      (
        await request(
          "owner",
          `/collections/${collectionId}/tracks/${trackB}`,
          { method: "DELETE" }
        )
      ).status
    ).toBe(204);
    expect(
      await (
        await request("owner", `/collections/${collectionId}/tracks`)
      ).json()
    ).toHaveLength(1);

    const deleted = await request("owner", `/collections/${collectionId}`, {
      method: "DELETE",
    });
    expect(deleted.status).toBe(204);
    expect(await deleted.text()).toBe("");
    expect(
      (await request("owner", `/collections/${collectionId}`)).status
    ).toBe(404);
    expect((await request("owner", "/collections/99999999")).status).toBe(404);
  });

  it("refuses a status from another project", async () => {
    requireProject();
    const collectionId = await mkCollection("Foreign Status Collection");

    const otherProject = await request("owner", "/projects", {
      method: "POST",
      body: JSON.stringify({
        name: `Foreign Status Project ${Date.now()}`,
        links: [],
      }),
    });
    const otherProjectId = (await otherProject.json()).id as number;

    const foreignStatus = await request("owner", "/statuses", {
      method: "POST",
      body: JSON.stringify({
        name: "Foreign Status",
        percentage: 50,
        projectId: otherProjectId,
      }),
    });
    expect(foreignStatus.status).toBe(201);
    const { id: foreignStatusId } = (await foreignStatus.json()) as {
      id: number;
    };

    const res = await request("owner", `/collections/${collectionId}`, {
      method: "PATCH",
      body: JSON.stringify({ statusId: foreignStatusId }),
    });
    expect(res.status).toBe(404);
  });

  it("derives notesText from notes and 409s attaching the same asset twice", async () => {
    requireProject();

    const created = await request("owner", "/collections", {
      method: "POST",
      body: JSON.stringify({
        title: "Generated Column Collection",
        projectId: suite.projectId,
        notes: [
          {
            type: "paragraph",
            content: [{ type: "text", text: "liner notes" }],
          },
        ],
        notesText: "hand-written notes text",
      }),
    });
    expect(created.status).toBe(201);
    const collection = (await created.json()) as {
      id: number;
      notesText: string;
    };
    expect(collection.notesText).toBe("liner notes");

    const asset = await uploadAsset("collection-attachment-twice.jpeg");
    const attach = () =>
      request("owner", `/collections/${collection.id}/attachments`, {
        method: "POST",
        body: JSON.stringify({ assetId: asset.id }),
      });
    expect((await attach()).status).toBe(201);
    expect((await attach()).status).toBe(409);
  });

  it("reports loudness spread, power-domain averaged spectrum, tempo spread, and detected keys", async () => {
    requireProject();
    const collectionId = await mkCollection("Measured Collection");
    const t1 = await mkTrack("Measure 1");
    const t2 = await mkTrack("Measure 2");
    const t3 = await mkTrack("Measure 3");

    for (const [trackId, trackNumber] of [
      [t1, 3],
      [t2, 2],
      [t3, 1],
    ] as const) {
      await request("owner", `/collections/${collectionId}/tracks`, {
        method: "POST",
        body: JSON.stringify({ trackId, trackNumber }),
      });
    }

    const hz = [20, 200, 2000];
    await mkPrimaryAudioWithLoudness(
      t1,
      -20,
      { hz, db: [-20, -20, -20] },
      { bpm: 90, musicalKey: "C major" }
    );
    await mkPrimaryAudioWithLoudness(
      t2,
      -10,
      { hz, db: [0, 0, 0] },
      { bpm: 128, musicalKey: "C major" }
    );
    await mkPrimaryAudioWithLoudness(t3, -16);

    const res = await request("viewer", `/collections/${collectionId}/status`);
    expect(res.status).toBe(200);
    const { loudness, spectrum, tempo, keys } = await res.json();

    expect(loudness).toEqual({
      min: -20,
      max: -10,
      median: -16,
      measured: 3,
      total: 3,
      tracks: [
        { id: t3, title: "Measure 3", lufs: -16 },
        { id: t2, title: "Measure 2", lufs: -10 },
        { id: t1, title: "Measure 1", lufs: -20 },
      ],
    });
    expect(spectrum.hz).toEqual(hz);
    // The mean is taken in the power domain, so 0 dB and −20 dB average −3.
    expect(spectrum.mean[0]).toBeCloseTo(-3, 1);
    expect(spectrum.min[0]).toBe(-20);
    expect(spectrum.max[0]).toBe(0);
    expect(spectrum.measured).toBe(2);
    expect(spectrum.total).toBe(3);
    expect(tempo).toEqual({
      min: 90,
      max: 128,
      median: 109,
      measured: 2,
      tracks: [
        { id: t2, title: "Measure 2", bpm: 128 },
        { id: t1, title: "Measure 1", bpm: 90 },
      ],
    });
    expect(keys).toEqual([
      { id: t2, title: "Measure 2", key: "C major" },
      { id: t1, title: "Measure 1", key: "C major" },
    ]);
  });

  it("reorders a collection track by setting its number", async () => {
    requireProject();
    const collectionId = await mkCollection("Reorder Collection");
    const t1 = await mkTrack("R1");
    const t2 = await mkTrack("R2");
    const t3 = await mkTrack("R3");

    for (const [trackId, trackNumber] of [
      [t1, 1],
      [t2, 2],
      [t3, 3],
    ] as const) {
      const res = await request(
        "owner",
        `/collections/${collectionId}/tracks`,
        {
          method: "POST",
          body: JSON.stringify({ trackId, trackNumber }),
        }
      );
      expect(res.status).toBe(200);
    }

    const numbers = async () => {
      const rows = (await (
        await request("owner", `/collections/${collectionId}/tracks`)
      ).json()) as { id: number; trackNumber: number }[];
      return Object.fromEntries(rows.map((r) => [r.id, r.trackNumber]));
    };

    // Setting a number that another track already holds swaps the two.
    const single = await request(
      "owner",
      `/collections/${collectionId}/tracks/${t1}/number`,
      { method: "PATCH", body: JSON.stringify({ trackNumber: 3 }) }
    );
    expect(single.status).toBe(200);
    const afterSingle = await numbers();
    expect(afterSingle[t1]).toBe(3);
    expect(afterSingle[t3]).toBe(1);
  });

  it("sets the whole running order, and refuses another project's track", async () => {
    requireProject();
    const collectionId = await mkCollection("Ordered Collection");
    const a = await mkTrack("Order A");
    const b = await mkTrack("Order B");
    const added = await request(
      "owner",
      `/collections/${collectionId}/tracks/bulk`,
      { method: "POST", body: JSON.stringify({ trackIds: [a, b] }) }
    );
    expect(await added.json()).toEqual({ added: 2 });

    const res = await request(
      "owner",
      `/collections/${collectionId}/tracks/order`,
      { method: "PUT", body: JSON.stringify({ trackIds: [b, a] }) }
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      count: 2,
      tracks: [
        { trackId: b, trackNumber: 1 },
        { trackId: a, trackNumber: 2 },
      ],
    });

    const foreign = await request(
      "owner",
      `/collections/${collectionId}/tracks/order`,
      { method: "PUT", body: JSON.stringify({ trackIds: [999_999_999] }) }
    );
    expect(foreign.status).toBe(404);
  });

  it("keeps an archived track listed, numbered and counted in its collection", async () => {
    requireProject();
    const collectionId = await mkCollection("Archived Member Collection");
    const done = await mkStatus("Archived Member Complete", 100);
    const live = await mkTrack("AM live");
    const shelved = await mkTrack("AM shelved");
    for (const [trackId, trackNumber] of [
      [live, 1],
      [shelved, 2],
    ] as const) {
      const res = await request(
        "owner",
        `/collections/${collectionId}/tracks`,
        {
          method: "POST",
          body: JSON.stringify({ trackId, trackNumber }),
        }
      );
      expect(res.status).toBe(200);
    }
    const patched = await request("owner", `/tracks/${shelved}`, {
      method: "PATCH",
      body: JSON.stringify({ statusId: done.id }),
    });
    expect(patched.status).toBe(200);
    await db
      .update(tracks)
      .set({ archivedAt: new Date() })
      .where(eq(tracks.id, shelved));

    const listed = (await (
      await request("owner", `/collections/${collectionId}/tracks`)
    ).json()) as {
      id: number;
      trackNumber: number;
      archivedAt: string | null;
    }[];
    expect(listed.map((t) => [t.id, t.trackNumber])).toEqual([
      [live, 1],
      [shelved, 2],
    ]);
    expect(listed.map((t) => t.archivedAt !== null)).toEqual([false, true]);

    const status = await (
      await request("owner", `/collections/${collectionId}/status`)
    ).json();
    expect(status).toMatchObject({ trackCount: 2, completeTrackCount: 1 });
  });

  it("counts the tracks Play would queue, primary or not", async () => {
    requireProject();
    const collectionId = await mkCollection("Half recorded");
    const playable = async () =>
      (
        await (
          await request("owner", `/collections/${collectionId}/status`)
        ).json()
      ).playableTrackCount;
    expect(await playable()).toBe(0);

    const silent = await mkTrack("Only an idea");
    const recorded = await mkTrack("Recorded");
    await mkPrimaryAudioWithLoudness(recorded, -9);
    await db
      .update(trackAudios)
      .set({ isPrimary: false })
      .where(eq(trackAudios.trackId, recorded));
    await db.insert(collectionTracks).values([
      { collectionId, trackId: silent },
      { collectionId, trackId: recorded },
    ]);

    expect(await playable()).toBe(1);
  });

  it("archives and unarchives collections, leaving their tracks live", async () => {
    requireProject();
    const shelved = await mkCollection("Shelved EP");
    const live = await mkCollection("Live EP");
    const trackId = await mkTrack("Shelved song");
    await request("owner", `/collections/${shelved}/tracks`, {
      method: "POST",
      body: JSON.stringify({ trackId }),
    });

    const change = async (verb: string, selection: object) => {
      const res = await request("editor", `/collections/bulk/${verb}`, {
        method: "POST",
        body: JSON.stringify({ projectId: suite.projectId, selection }),
      });
      expect(res.status).toBe(200);
      return res.json();
    };
    const listed = async (query = "") => {
      const res = await request(
        "viewer",
        `/projects/${suite.projectId}/collections/paginated?pageSize=100${query}`
      );
      return ((await res.json()).rows as { id: number }[]).map((r) => r.id);
    };

    expect(await change("archive", { ids: [shelved] })).toEqual({
      ids: [shelved],
      sessionCount: 0,
    });
    // Archiving again changes nothing, and says so.
    expect((await change("archive", { ids: [shelved] })).ids).toEqual([]);

    expect(await listed()).toContain(live);
    expect(await listed()).not.toContain(shelved);
    expect(await listed("&archived=only")).toEqual([shelved]);
    expect(await listed("&archived=include")).toContain(shelved);
    expect(
      (await (await request("viewer", `/tracks/${trackId}`)).json()).archivedAt
    ).toBeNull();

    const found = await (
      await request(
        "viewer",
        `/projects/${suite.projectId}/search?q=Shelved%20EP&types=collection`
      )
    ).json();
    expect(
      found.find((hit: { id: number }) => hit.id === shelved)
    ).toMatchObject({ archived: true });

    // Neither create nor edit can set the column.
    await request("owner", `/collections/${live}`, {
      method: "PATCH",
      body: JSON.stringify({ archivedAt: new Date().toISOString() }),
    });
    expect(await listed()).toContain(live);

    expect(
      (await change("unarchive", { all: true, archived: "only" })).ids
    ).toEqual([shelved]);
    expect(await listed()).toContain(shelved);

    const refused = await request("viewer", "/collections/bulk/archive", {
      method: "POST",
      body: JSON.stringify({
        projectId: suite.projectId,
        selection: { ids: [live] },
      }),
    });
    expect(refused.status).toBe(403);
  });

  it("duplicates a collection with its tracks in order, but not its codes or date", async () => {
    requireProject();
    const id = await mkCollection("Deluxe source");
    const first = await mkTrack("Opener");
    const second = await mkTrack("Closer");
    const json = (method: string, body: object) => ({
      method,
      body: JSON.stringify(body),
    });
    await request(
      "owner",
      `/collections/${id}/tracks/bulk`,
      json("POST", { trackIds: [second, first] })
    );
    await request(
      "owner",
      `/collections/${id}`,
      json("PATCH", { upc: "036000291452", releaseDate: "2026-01-02" })
    );

    const res = await request(
      "editor",
      `/collections/${id}/duplicate`,
      json("POST", {})
    );
    expect(res.status).toBe(201);
    const copy = await res.json();
    expect(copy).toMatchObject({
      title: "Deluxe source (copy)",
      upc: null,
      releaseDate: null,
      projectId: suite.projectId,
    });

    const order = async (collectionId: number) =>
      (
        (await (
          await request("viewer", `/collections/${collectionId}/tracks`)
        ).json()) as { id: number; trackNumber: number | null }[]
      ).map((t) => [t.id, t.trackNumber]);
    expect(await order(copy.id)).toEqual([
      [second, 1],
      [first, 2],
    ]);
    expect(await order(copy.id)).toEqual(await order(id));
  });

  it("gates collection endpoints by role", async () => {
    requireProject();
    const collectionId = await mkCollection("Gated Collection");
    const trackId = await mkTrack("Gated Coll Track");
    const asset = await uploadAsset("collection-attachment.jpeg");

    await expectAccess("GET", `/collections/${collectionId}`, { viewer: 200 });
    await expectAccess("GET", `/collections/${collectionId}/tracks`, {
      viewer: 200,
    });
    await expectAccess(
      "GET",
      `/collections/${collectionId}/status`,
      { viewer: 200 },
      undefined,
      (body) => {
        const totals = body as {
          totalStatus: number;
          runtimeMs: number;
          runtimeComplete: boolean;
          trackCount: number;
          completeTrackCount: number;
        };
        expect(totals.totalStatus).toBeTypeOf("number");
        expect(totals.runtimeMs).toBeTypeOf("number");
        expect(totals.runtimeComplete).toBeTypeOf("boolean");
        expect(totals.completeTrackCount).toBeLessThanOrEqual(
          totals.trackCount
        );
      }
    );
    await expectAccess("GET", `/collections/${collectionId}/audios/primary`, {
      viewer: 200,
    });

    await expectAccess(
      "POST",
      "/collections",
      { viewer: 403, editor: 201 },
      { title: "Editor Collection", projectId: suite.projectId }
    );
    await expectAccess(
      "PATCH",
      `/collections/${collectionId}`,
      { viewer: 403, editor: 200 },
      { title: "Editor Renamed Collection" }
    );
    await expectAccess(
      "POST",
      `/collections/${collectionId}/attachments`,
      { viewer: 403, editor: 201 },
      { assetId: asset.id }
    );
    await expectAccess(
      "POST",
      `/collections/${collectionId}/tracks`,
      { viewer: 403, editor: 200 },
      { trackId, trackNumber: 1 }
    );
    await expectAccess(
      "PATCH",
      `/collections/${collectionId}/tracks/${trackId}/number`,
      { viewer: 403, editor: 200 },
      { trackNumber: 2 }
    );
    await expectAccess(
      "PUT",
      `/collections/${collectionId}/tracks/order`,
      { viewer: 403, editor: 200 },
      { trackIds: [trackId] }
    );
    await expectAccess(
      "DELETE",
      `/collections/${collectionId}/tracks/bulk`,
      { viewer: 403, editor: 200 },
      { trackIds: [999_999_999] }
    );
    await expectAccess(
      "DELETE",
      `/collections/${collectionId}/tracks/${trackId}`,
      {
        viewer: 403,
        editor: 204,
      }
    );
  });
});

describe("collection create under the project's defaults", () => {
  async function createCollection(body: Record<string, unknown>) {
    const res = await request("editor", "/collections", {
      method: "POST",
      body: JSON.stringify({ projectId: suite.projectId, ...body }),
    });
    expect(res.status).toBe(201);
    const { id } = (await res.json()) as { id: number };
    return (await (await request("owner", `/collections/${id}`)).json()) as {
      statusId?: number;
      labels: { id: number }[];
    };
  }

  it("fills omitted status and labels from defaults, respects explicit null, and falls back if default is gone", async () => {
    requireProject();
    const status = await mkStatus("Default Collection Status");
    const labelRes = await request(
      "owner",
      `/projects/${suite.projectId}/labels`,
      { method: "POST", body: JSON.stringify({ name: "default-collection" }) }
    );
    const label = (await labelRes.json()) as { id: number };

    const defaulted = await withProjectPolicyForTest(
      suite.projectId,
      { defaults: { collectionStatusId: status.id, labelIds: [label.id] } },
      () => createCollection({ title: "Defaulted Collection" })
    );
    expect(defaulted.statusId).toBe(status.id);
    expect(defaulted.labels.map((l) => l.id)).toEqual([label.id]);

    const statusless = await withProjectPolicyForTest(
      suite.projectId,
      { defaults: { collectionStatusId: status.id } },
      () => createCollection({ title: "Statusless Collection", statusId: null })
    );
    // The detail leaves a null status out rather than sending null.
    expect(statusless.statusId).toBeUndefined();

    const fallback = await withProjectPolicyForTest(
      suite.projectId,
      { defaults: { collectionStatusId: 2_000_000_000 } },
      () => createCollection({ title: "Missing Default Collection" })
    );
    const [first] = (await (
      await request("owner", `/projects/${suite.projectId}/statuses`)
    ).json()) as { id: number }[];
    expect(fallback.statusId).toBe(first!.id);
  });
});
