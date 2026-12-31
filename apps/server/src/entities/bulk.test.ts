import { afterAll, beforeAll, describe, expect, it, spyOn } from "bun:test";

import { and, eq, inArray } from "drizzle-orm";
import pg from "pg";
import { db } from "../db/index.js";
import { activity } from "../db/schema/activity.js";
import { bulkSelectionSchema } from "../db/queries/pagination.js";
import { levelByName } from "../db/queries/priority-levels.js";
import { tracks } from "../db/schema/tracks.js";
import { setBindParamLimitForTest } from "../lib/chunk.js";
import type { Actor, Caller } from "../test/fixtures.js";
import { ENTITIES } from "./index.js";
import { setupSuite } from "../test/fixtures.js";
import { holdTransaction } from "../test/held-transaction.js";

const sqlTextOf = ([first]: unknown[]): string =>
  typeof first === "string"
    ? first
    : String((first as { text?: unknown } | undefined)?.text ?? "");

const countActivityInserts = (calls: unknown[][]): number =>
  calls.filter((args) => /insert\s+into\s+"activity"/i.test(sqlTextOf(args)))
    .length;

const suite = setupSuite("Bulk");
const {
  editor,
  requireProject,
  request,
  requestAs,
  expectAccess,
  mkTrack,
  mkCollection,
  mkSession,
  mkStatus,
} = suite;

describe("bulk actions", () => {
  it("applies one patch to lists of track, collection, and session ids", async () => {
    requireProject();
    const a = await mkTrack("Bulk A");
    const b = await mkTrack("Bulk B");
    const c = await mkTrack("Bulk C");
    const status = await mkStatus("Bulk Target");

    const res = await request("owner", "/tracks/bulk", {
      method: "PATCH",
      body: JSON.stringify({
        projectId: suite.projectId,
        selection: { ids: [a, b] },
        patch: { statusId: status.id },
      }),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ updated: 2 });

    const [aRow, bRow, cRow] = await Promise.all(
      [a, b, c].map(async (id) =>
        (await request("owner", `/tracks/${id}`)).json()
      )
    );
    expect(aRow.statusId).toBe(status.id);
    expect(bRow.statusId).toBe(status.id);
    expect(cRow.statusId).not.toBe(status.id);

    const c1 = await mkCollection("Bulk Coll 1");
    const c2 = await mkCollection("Bulk Coll 2");
    const collRes = await request("owner", "/collections/bulk", {
      method: "PATCH",
      body: JSON.stringify({
        projectId: suite.projectId,
        selection: { ids: [c1, c2] },
        patch: { statusId: status.id },
      }),
    });
    expect(collRes.status).toBe(200);
    expect((await collRes.json()).updated).toBe(2);

    const s1 = await mkSession({ name: "Bulk Sess 1" });
    const s2 = await mkSession({ name: "Bulk Sess 2" });
    const sessRes = await request("owner", "/sessions/bulk", {
      method: "PATCH",
      body: JSON.stringify({
        projectId: suite.projectId,
        selection: { ids: [s1.id, s2.id] },
        patch: { daw: "logic-pro" },
      }),
    });
    expect(sessRes.status).toBe(200);
    expect((await sessRes.json()).updated).toBe(2);
  });

  it("select-all-matching honours the filter and stays inside the project", async () => {
    requireProject();
    const keep = await mkStatus("Bulk Keep");
    const move = await mkStatus("Bulk Move");
    const m1 = await mkTrack("SAM match 1");
    const m2 = await mkTrack("SAM match 2");
    const other = await mkTrack("SAM other");

    await request("owner", "/tracks/bulk", {
      method: "PATCH",
      body: JSON.stringify({
        projectId: suite.projectId,
        selection: { ids: [m1, m2] },
        patch: { statusId: keep.id },
      }),
    });

    const res = await request("owner", "/tracks/bulk", {
      method: "PATCH",
      body: JSON.stringify({
        projectId: suite.projectId,
        selection: { all: true, status: String(keep.id) },
        patch: { statusId: move.id },
      }),
    });
    expect(res.status).toBe(200);
    expect((await res.json()).updated).toBe(2);

    const otherRow = await (await request("owner", `/tracks/${other}`)).json();
    expect(otherRow.statusId).not.toBe(move.id);
  });

  it("answers a bulk patch and a bulk label change with the writes that undo them", async () => {
    requireProject();
    const before = await mkStatus("Undo Before");
    const after = await mkStatus("Undo After");
    const had = await mkTrack("Undo had");
    const alsoHad = await mkTrack("Undo also had");
    const already = await mkTrack("Undo already there");
    const patch = async (body: Record<string, unknown>, path = "") => {
      const res = await request("owner", `/tracks/bulk${path}`, {
        method: "PATCH",
        body: JSON.stringify({ projectId: suite.projectId, ...body }),
      });
      expect(res.status).toBe(200);
      return res.json();
    };
    await patch({
      selection: { ids: [had, alsoHad] },
      patch: { statusId: before.id, artists: ["Amy"] },
    });
    await patch({
      selection: { ids: [already] },
      patch: { statusId: after.id },
    });

    const all = [had, alsoHad, already];
    const { undo } = await patch({
      selection: { ids: all },
      patch: { statusId: after.id },
    });
    expect(undo).toEqual([
      {
        ids: [had, alsoHad],
        patch: { statusId: before.id },
        expected: { statusId: after.id },
      },
    ]);
    for (const { ids, patch: back, expected } of undo) {
      await patch({ selection: { ids }, patch: back, expected });
    }
    const rows = await db
      .select({ id: tracks.id, statusId: tracks.statusId })
      .from(tracks)
      .where(inArray(tracks.id, all))
      .orderBy(tracks.id);
    expect(rows.map((row) => row.statusId)).toEqual([
      before.id,
      before.id,
      after.id,
    ]);

    const label = await (
      await request("owner", `/projects/${suite.projectId}/labels`, {
        method: "POST",
        body: JSON.stringify({ name: "Undo label" }),
      })
    ).json();
    const add = { add: [label.id], remove: [] };
    await patch({ selection: { ids: [had] }, ...add }, "/labels");
    const labelled = await patch(
      { selection: { ids: all }, ...add },
      "/labels"
    );
    expect(labelled.undo).toEqual([
      { ids: [alsoHad, already], add: [], remove: [label.id] },
    ]);

    const named = await patch(
      {
        selection: { ids: [had, already] },
        add: [],
        remove: [],
        names: ["Undo made here"],
      },
      "/labels"
    );
    expect(named.updated).toBe(2);
    const row = await (await request("owner", `/tracks/${had}`)).json();
    expect(row.labels.map((l: { name: string }) => l.name).sort()).toEqual([
      "Undo label",
      "Undo made here",
    ]);
  });

  it("leaves a row that changed after the bulk patch out of its undo", async () => {
    requireProject();
    const was = await mkStatus("Undo Was");
    const set = await mkStatus("Undo Set");
    const newer = await mkStatus("Undo Newer");
    const untouched = await mkTrack("Undo untouched");
    const changed = await mkTrack("Undo changed since");
    const write = async (ids: number[], body: Record<string, unknown>) => {
      const res = await request("owner", "/tracks/bulk", {
        method: "PATCH",
        body: JSON.stringify({
          projectId: suite.projectId,
          selection: { ids },
          ...body,
        }),
      });
      expect(res.status).toBe(200);
      return res.json();
    };
    const statuses = async () =>
      (
        await db
          .select({ statusId: tracks.statusId })
          .from(tracks)
          .where(inArray(tracks.id, [untouched, changed]))
          .orderBy(tracks.id)
      ).map((row) => row.statusId);

    await write([untouched, changed], { patch: { statusId: was.id } });
    const { undo } = await write([untouched, changed], {
      patch: { statusId: set.id },
    });
    await write([changed], { patch: { statusId: newer.id } });
    // Another field's change is no reason to keep the status.
    await write([untouched], { patch: { artists: ["Amy"] } });

    const [{ ids, patch, expected }] = undo;
    expect((await write(ids, { patch, expected })).updated).toBe(1);
    expect(await statuses()).toEqual([was.id, newer.id]);

    expect(await write(ids, { patch, expected })).toEqual({
      updated: 0,
      undo: [],
    });
    expect(await statuses()).toEqual([was.id, newer.id]);
  });

  it("puts custom field values back, empty ones included", async () => {
    requireProject();
    const field = await (
      await request("owner", `/projects/${suite.projectId}/fields`, {
        method: "POST",
        body: JSON.stringify({
          kind: "track",
          name: "Undo mood",
          type: "text",
        }),
      })
    ).json();
    const key = `cf_${field.id}`;
    const set = await mkTrack("Undo field set");
    const empty = await mkTrack("Undo field empty");
    const write = async (ids: number[], patch: unknown, expected?: unknown) =>
      (
        await request("owner", "/tracks/bulk", {
          method: "PATCH",
          body: JSON.stringify({
            projectId: suite.projectId,
            selection: { ids },
            patch,
            expected,
          }),
        })
      ).json();
    await write([set], { fields: { [key]: "Dark" } });
    const third = await mkTrack("Undo field third");
    // The value is stored trimmed, and that is what an undo compares with.
    const { undo } = await write([set, empty, third], {
      fields: { [key]: " Bright " },
    });
    const expected = { fields: { [key]: "Bright" } };
    expect(undo).toEqual([
      { ids: [set], patch: { fields: { [key]: "Dark" } }, expected },
      { ids: [empty, third], patch: { fields: { [key]: null } }, expected },
    ]);

    await write([third], { fields: { [key]: "Newer" } });
    for (const { ids, patch, expected } of undo) {
      await write(ids, patch, expected);
    }
    const held = await Promise.all(
      [set, empty, third].map(
        async (id) =>
          (await (await request("owner", `/tracks/${id}`)).json()).fields[key]
      )
    );
    expect(held).toEqual(["Dark", undefined, "Newer"]);
  });

  it.each([
    ["track", "priority"],
    ["session", "priority"],
    ["collection", "priority"],
    ["track", "custom field"],
    ["collection", "custom field"],
  ] as const)(
    "spares a %s whose newer %s lands while the undo waits to write",
    async (kind, what) => {
      requireProject();
      const module = ENTITIES[kind];
      const make = {
        track: mkTrack,
        session: async (name: string) => (await mkSession({ name })).id,
        collection: mkCollection,
      }[kind];
      const send = async (id: number, body: Record<string, unknown>) => {
        const res = await request("owner", `/${kind}s/bulk`, {
          method: "PATCH",
          body: JSON.stringify({
            projectId: suite.projectId,
            selection: { ids: [id] },
            ...body,
          }),
        });
        expect(res.status).toBe(200);
        return res.json();
      };
      const patches = async (): Promise<Record<string, unknown>[]> => {
        const names = ["Low", "Medium", "High"];
        if (what === "priority") {
          const levels = await Promise.all(
            names.map((name) => levelByName(suite.projectId!, name))
          );
          return levels.map((level) => ({ priorityId: level!.id }));
        }
        const field = await (
          await request("owner", `/projects/${suite.projectId}/fields`, {
            method: "POST",
            body: JSON.stringify({ kind, name: "Undo race", type: "text" }),
          })
        ).json();
        return names.map((name) => ({ fields: { [`cf_${field.id}`]: name } }));
      };
      const [was, set, newer] = await patches();

      const id = await make(`Undo race ${what}`);
      await send(id, { patch: was });
      const { undo } = await send(id, { patch: set });
      const [{ patch, expected }] = undo;

      const held = await holdTransaction(async (tx) => {
        await module.update(id, newer, tx);
      });
      const undone = send(id, { patch, expected });
      await held.blocking();
      await held.commit();

      expect(await undone).toEqual({ updated: 0, undo: [] });
      expect(await module.row(id)).toMatchObject(newer!);
    }
  );

  it("rejects a bulk patch from a viewer and an outsider", async () => {
    requireProject();
    const t = await mkTrack("Bulk Gated");
    await expectAccess(
      "PATCH",
      "/tracks/bulk",
      { viewer: 403, editor: 200 },
      {
        projectId: suite.projectId,
        selection: { ids: [t] },
        patch: { title: "bulk-renamed" },
      }
    );
  });

  it("bulk-adds many tracks to a collection, ignoring existing members", async () => {
    requireProject();
    const col = await mkCollection("Bulk Add Target");
    const t1 = await mkTrack("BA 1");
    const t2 = await mkTrack("BA 2");

    await request("owner", `/collections/${col}/tracks`, {
      method: "POST",
      body: JSON.stringify({ trackId: t1 }),
    });

    const res = await request("owner", `/collections/${col}/tracks/bulk`, {
      method: "POST",
      body: JSON.stringify({ trackIds: [t1, t2] }),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ added: 1 });

    const tracks = (await (
      await request("owner", `/collections/${col}/tracks`)
    ).json()) as { id: number }[];
    expect(tracks.map((t) => t.id).sort()).toEqual([t1, t2].sort());
  });
});

describe("bulk labels", () => {
  async function mkLabel(name: string, projectId = suite.projectId) {
    const res = await request("owner", `/projects/${projectId}/labels`, {
      method: "POST",
      body: JSON.stringify({ name }),
    });
    return (await res.json()) as { id: number; name: string };
  }

  async function labelNames(trackId: number): Promise<string[]> {
    const row = (await (
      await request("owner", `/tracks/${trackId}`)
    ).json()) as { labels: { name: string }[] };
    return row.labels.map((l) => l.name).sort();
  }

  const bulkLabels = (
    body: Record<string, unknown>,
    caller: Caller = "owner"
  ) =>
    request(caller, "/tracks/bulk/labels", {
      method: "PATCH",
      body: JSON.stringify({ projectId: suite.projectId, ...body }),
    });

  it("adds and removes labels by ids or filter without double-counting, and refuses overlap", async () => {
    requireProject();
    const a = await mkLabel("Bulk Label A");
    const b = await mkLabel("Bulk Label B");
    const status = await mkStatus("Bulk Labels Status");
    const t1 = await mkTrack("Bulk Labels T1");
    const t2 = await mkTrack("Bulk Labels T2");

    await request("owner", `/tracks/${t1}/labels`, {
      method: "PUT",
      body: JSON.stringify({ labelIds: [a.id] }),
    });

    const addRes = await bulkLabels({
      selection: { ids: [t1, t2] },
      add: [a.id, b.id],
      remove: [],
    });
    expect(addRes.status).toBe(200);
    expect(await addRes.json()).toMatchObject({ updated: 2 });
    expect(await labelNames(t1)).toEqual(["Bulk Label A", "Bulk Label B"]);
    expect(await labelNames(t2)).toEqual(["Bulk Label A", "Bulk Label B"]);

    // Adding an already-present label counts 0.
    const noopRes = await bulkLabels({
      selection: { ids: [t1] },
      add: [a.id],
      remove: [],
    });
    expect(await noopRes.json()).toMatchObject({ updated: 0 });

    // Remove by filter leaves non-matching tracks alone.
    await request("owner", `/tracks/${t1}`, {
      method: "PATCH",
      body: JSON.stringify({ statusId: status.id }),
    });
    const removeRes = await bulkLabels({
      selection: { all: true, status: String(status.id) },
      add: [],
      remove: [b.id],
    });
    expect(await removeRes.json()).toMatchObject({ updated: 1 });
    expect(await labelNames(t1)).toEqual(["Bulk Label A"]);
    expect(await labelNames(t2)).toEqual(["Bulk Label A", "Bulk Label B"]);

    expect(
      (
        await bulkLabels({
          selection: { ids: [t1] },
          add: [a.id],
          remove: [a.id],
        })
      ).status
    ).toBe(400);
  });

  it("refuses foreign labels and viewers", async () => {
    requireProject();
    const other = await suite.throwawayProject("Bulk Labels Other");
    const foreign = await (
      await requestAs(other.owner, `/projects/${other.id}/labels`, {
        method: "POST",
        body: JSON.stringify({ name: "Bulk Label Foreign" }),
      })
    ).json();
    const label = await mkLabel("Bulk Label Viewer");
    const t = await mkTrack("Bulk Labels Foreign Target");

    expect(
      (
        await bulkLabels({
          selection: { ids: [t] },
          add: [foreign.id],
          remove: [],
        })
      ).status
    ).toBe(400);

    await expectAccess(
      "PATCH",
      "/tracks/bulk/labels",
      { viewer: 403, editor: 200 },
      {
        projectId: suite.projectId,
        selection: { ids: [t] },
        add: [label.id],
        remove: [],
      }
    );
  });

  it("writes every row across a selection larger than one bind-parameter chunk", async () => {
    requireProject();
    const label = await mkLabel("Bulk Label Chunked");
    const trackIds = await Promise.all(
      Array.from({ length: 5 }, (_, i) => mkTrack(`Bulk Labels Chunk ${i}`))
    );

    // Low enough that the insert, the before/after reads and the remove
    // delete each split this 5-track selection across several chunks.
    setBindParamLimitForTest(5);
    try {
      const addRes = await bulkLabels({
        selection: { ids: trackIds },
        add: [label.id],
        remove: [],
      });
      expect(addRes.status).toBe(200);
      expect((await addRes.json()).updated).toBe(5);
      for (const id of trackIds) {
        expect(await labelNames(id)).toEqual(["Bulk Label Chunked"]);
      }

      const removeRes = await bulkLabels({
        selection: { ids: trackIds },
        add: [],
        remove: [label.id],
      });
      expect(removeRes.status).toBe(200);
      expect((await removeRes.json()).updated).toBe(5);
      for (const id of trackIds) {
        expect(await labelNames(id)).toEqual([]);
      }
    } finally {
      setBindParamLimitForTest(undefined);
    }
  });

  it("batches activity inserts in constant queries for a 50-track bulk label update", async () => {
    requireProject();
    const label = await mkLabel("Bulk Label Batched 50");
    const priority = await levelByName(suite.projectId, "Medium");
    const seeded = await db
      .insert(tracks)
      .values(
        Array.from({ length: 50 }, (_, i) => ({
          projectId: suite.projectId,
          priorityId: priority!.id,
          title: `Bulk Label 50 #${i}`,
          artists: [],
        }))
      )
      .returning({ id: tracks.id });
    const trackIds = seeded.map((t) => t.id);

    const querySpy = spyOn(pg.Client.prototype, "query");
    try {
      const res = await bulkLabels({
        selection: { ids: trackIds },
        add: [label.id],
        remove: [],
      });
      expect(res.status).toBe(200);
      expect((await res.json()).updated).toBe(50);
      expect(countActivityInserts(querySpy.mock.calls)).toBe(1);
    } finally {
      querySpy.mockRestore();
    }

    const rows = await db
      .select()
      .from(activity)
      .where(
        and(
          eq(activity.projectId, suite.projectId),
          eq(activity.entityType, "track"),
          inArray(activity.entityId, trackIds)
        )
      );
    expect(rows).toHaveLength(50);
    for (const row of rows) {
      expect(row.action).toBe("updated");
      expect(row.changes).toEqual({
        labels: { from: [], to: ["Bulk Label Batched 50"] },
      });
    }
  });
});

describe("bulk delete", () => {
  /**
   * A project of the suite owner's own, so a selection can name rows the
   * gated project does not hold and the endpoint can be seen ignoring them.
   */
  let otherProjectId: number;
  let otherTrackId: number;
  let fixtureError: unknown = null;

  const requireFixture = () => {
    requireProject();
    if (fixtureError) {
      throw new Error(`bulk delete fixture failed: ${String(fixtureError)}`);
    }
  };

  beforeAll(async () => {
    if (suite.setUpFailed) return;
    try {
      const created = await request("owner", "/projects", {
        method: "POST",
        body: JSON.stringify({
          name: `Bulk Delete Other ${Date.now()}`,
          links: [],
        }),
      });
      otherProjectId = (await created.json()).id as number;

      const track = await request("owner", "/tracks", {
        method: "POST",
        body: JSON.stringify({
          title: "Foreign Track",
          artists: [],
          projectId: otherProjectId,
        }),
      });
      otherTrackId = (await track.json()).id as number;
    } catch (error) {
      fixtureError = error;
    }
  });

  afterAll(async () => {
    if (otherProjectId == null) return;
    await request("owner", `/projects/${otherProjectId}`, { method: "DELETE" });
  });

  const bulkDelete = (
    resource: string,
    selection: unknown,
    caller: Caller = "owner",
    scope = suite.projectId
  ) =>
    request(caller, `/${resource}/bulk`, {
      method: "DELETE",
      body: JSON.stringify({ projectId: scope, selection }),
    });

  it("deletes tracks (logging activity), collections (sparing their tracks), and sessions by id list", async () => {
    requireFixture();
    const doomed = [
      await mkTrack("Bulk Doomed A"),
      await mkTrack("Bulk Doomed B"),
    ];
    const spared = await mkTrack("Bulk Spared");
    const collectionId = await mkCollection("Bulk Collection");
    await request("owner", `/collections/${collectionId}/tracks`, {
      method: "POST",
      body: JSON.stringify({ trackId: spared }),
    });
    const session = await mkSession({ name: "Bulk Session" });

    const trackRes = await bulkDelete("tracks", { ids: doomed });
    expect(trackRes.status).toBe(200);
    expect(await trackRes.json()).toEqual({ deleted: 2, ids: doomed });
    for (const id of doomed) {
      expect((await request("owner", `/tracks/${id}`)).status).toBe(404);
      const feed = await (
        await request(
          "owner",
          `/projects/${suite.projectId}/activity?entityType=track&entityId=${id}`
        )
      ).json();
      expect(
        feed.filter((r: { action: string }) => r.action === "deleted")
      ).toHaveLength(1);
    }

    expect(
      await (await bulkDelete("collections", { ids: [collectionId] })).json()
    ).toMatchObject({ deleted: 1 });
    expect(
      (await request("owner", `/collections/${collectionId}`)).status
    ).toBe(404);
    expect((await request("owner", `/tracks/${spared}`)).status).toBe(200);

    expect(
      await (await bulkDelete("sessions", { ids: [session.id] })).json()
    ).toMatchObject({ deleted: 1 });
    expect((await request("owner", `/sessions/${session.id}`)).status).toBe(
      404
    );
  });

  it("deletes only rows matching a filter selection", async () => {
    requireFixture();
    const status = await mkStatus("Bulk Filter");
    const matching = await mkTrack("Bulk Filtered In");
    const other = await mkTrack("Bulk Filtered Out");

    await request("owner", `/tracks/${matching}`, {
      method: "PATCH",
      body: JSON.stringify({ statusId: status.id }),
    });

    const res = await bulkDelete("tracks", { all: true, status: status.id });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ deleted: 1 });

    expect((await request("owner", `/tracks/${matching}`)).status).toBe(404);
    expect((await request("owner", `/tracks/${other}`)).status).toBe(200);
  });

  it("ignores foreign-project ids and refuses viewers", async () => {
    requireFixture();
    const mine = await mkTrack("Bulk Mine");
    const viewerTrack = await mkTrack("Bulk Viewer Refused");

    const res = await bulkDelete("tracks", { ids: [mine, otherTrackId] });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ deleted: 1, ids: [mine] });
    expect((await request("owner", `/tracks/${mine}`)).status).toBe(404);
    expect((await request("owner", `/tracks/${otherTrackId}`)).status).toBe(
      200
    );

    expect(
      (await bulkDelete("tracks", { ids: [viewerTrack] }, "viewer")).status
    ).toBe(403);
    expect((await request("owner", `/tracks/${viewerTrack}`)).status).toBe(200);
  });
});

describe("moving an entity between projects", () => {
  /**
   * A second project the suite owner and editor both belong to, so a move has
   * somewhere legitimate to land, and a third the viewer is only a viewer in,
   * so the target-side role check has something to refuse.
   */
  let targetProjectId: number;
  let fixtureError: unknown = null;

  const requireFixture = () => {
    requireProject();
    if (fixtureError) {
      throw new Error(`move fixture failed: ${String(fixtureError)}`);
    }
  };

  /** Invites `actor` into `intoProject` at `role`, the way a real user joins. */
  async function join(
    actor: Actor,
    intoProject: number,
    role: "editor" | "viewer"
  ) {
    const invited = await request("owner", `/projects/${intoProject}/invites`, {
      method: "POST",
      body: JSON.stringify({ email: actor.email, role }),
    });
    const { token } = await invited.json();
    await requestAs(actor, `/invites/${token}/accept`, { method: "POST" });
  }

  beforeAll(async () => {
    if (suite.setUpFailed) return;
    try {
      const created = await request("owner", "/projects", {
        method: "POST",
        body: JSON.stringify({
          name: `Move Target ${Date.now()}`,
          links: [],
        }),
      });
      targetProjectId = (await created.json()).id as number;
      await join(editor, targetProjectId, "viewer");
    } catch (error) {
      fixtureError = error;
    }
  });

  afterAll(async () => {
    if (targetProjectId == null) return;
    await request("owner", `/projects/${targetProjectId}`, {
      method: "DELETE",
    });
  });

  const move = (
    resource: string,
    id: number,
    intoProject: number,
    caller: Caller = "owner"
  ) =>
    request(caller, `/${resource}/${id}/move`, {
      method: "POST",
      body: JSON.stringify({ projectId: intoProject }),
    });

  const moveBulk = (
    resource: string,
    selection: unknown,
    intoProject: number,
    caller: Caller = "owner"
  ) =>
    request(caller, `/${resource}/bulk/move`, {
      method: "POST",
      body: JSON.stringify({
        projectId: suite.projectId,
        selection,
        targetProjectId: intoProject,
      }),
    });

  it("re-homes tracks, collections, and sessions and logs the move in both project feeds", async () => {
    requireFixture();
    const trackId = await mkTrack("Route Move Track");
    const collectionId = await mkCollection("Route Move Collection");
    const session = await mkSession({ name: "Route Move Session" });

    const movedTrack = await move("tracks", trackId, targetProjectId);
    expect(movedTrack.status).toBe(200);
    expect((await movedTrack.json()).projectId).toBe(targetProjectId);

    for (const feedProject of [suite.projectId, targetProjectId]) {
      const feed = await (
        await request(
          "owner",
          `/projects/${feedProject}/activity?entityType=track&entityId=${trackId}`
        )
      ).json();
      const moved = feed.find(
        (row: { action: string; changes?: Record<string, unknown> }) =>
          row.action === "updated" && row.changes?.projectId
      );
      expect(moved.changes.projectId).toEqual({
        from: suite.projectId,
        to: targetProjectId,
      });
    }

    expect(
      (await (await move("collections", collectionId, targetProjectId)).json())
        .projectId
    ).toBe(targetProjectId);
    expect(
      (await (await move("sessions", session.id, targetProjectId)).json())
        .projectId
    ).toBe(targetProjectId);
  });

  it("enforces source/target roles, unseen-project refusal, and same-project 400 on single and bulk moves", async () => {
    requireFixture();
    const trackId = await mkTrack("Route Move Refused");

    expect(
      (await move("tracks", trackId, targetProjectId, "editor")).status
    ).toBe(403);
    expect((await move("tracks", trackId, 2_000_000_000)).status).toBe(403);
    expect((await move("tracks", trackId, suite.projectId)).status).toBe(400);
    expect(
      (await move("tracks", trackId, targetProjectId, "viewer")).status
    ).toBe(403);

    expect(
      (await moveBulk("tracks", { ids: [trackId] }, targetProjectId, "editor"))
        .status
    ).toBe(403);
    expect(
      (await moveBulk("tracks", { ids: [trackId] }, targetProjectId, "viewer"))
        .status
    ).toBe(403);
    expect(
      (await (await request("owner", `/tracks/${trackId}`)).json()).projectId
    ).toBe(suite.projectId);
  });

  it("bulk-moves explicit ids, select-all-matching sets, and empty selections", async () => {
    requireFixture();
    const status = await mkStatus("Bulk Move Filtered");
    const a = await mkTrack("Bulk Move A");
    const b = await mkTrack("Bulk Move B");
    const c = await mkTrack("Bulk Move Filtered C");
    await mkTrack("Bulk Move Unselected");

    expect(
      await (await moveBulk("tracks", { ids: [a, b] }, targetProjectId)).json()
    ).toEqual({ moved: 2, droppedFields: [], priorityFallbacks: [] });
    expect(
      (await (await request("owner", `/tracks/${a}`)).json()).projectId
    ).toBe(targetProjectId);

    await request("owner", `/tracks/${c}`, {
      method: "PATCH",
      body: JSON.stringify({ statusId: status.id }),
    });
    expect(
      await (
        await moveBulk(
          "tracks",
          { all: true, status: String(status.id) },
          targetProjectId
        )
      ).json()
    ).toEqual({ moved: 1, droppedFields: [], priorityFallbacks: [] });

    // A status that names nothing, or is not one, must never widen to every row.
    for (const unknown of [-1, "7,x"]) {
      expect(
        await (
          await moveBulk(
            "tracks",
            { all: true, status: unknown },
            targetProjectId
          )
        ).json()
      ).toEqual({ moved: 0, droppedFields: [], priorityFallbacks: [] });
    }
  });

  it("batches activity inserts in constant queries for a 50-track bulk move", async () => {
    requireFixture();
    const priority = await levelByName(suite.projectId, "Medium");
    const seeded = await db
      .insert(tracks)
      .values(
        Array.from({ length: 50 }, (_, i) => ({
          projectId: suite.projectId,
          priorityId: priority!.id,
          title: `Bulk Move 50 #${i}`,
          artists: [],
        }))
      )
      .returning({ id: tracks.id });
    const trackIds = seeded.map((t) => t.id);

    const querySpy = spyOn(pg.Client.prototype, "query");
    try {
      const res = await moveBulk("tracks", { ids: trackIds }, targetProjectId);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        moved: 50,
        droppedFields: [],
        priorityFallbacks: [],
      });
      expect(countActivityInserts(querySpy.mock.calls)).toBe(1);
    } finally {
      querySpy.mockRestore();
    }

    for (const pid of [suite.projectId, targetProjectId]) {
      const rows = await db
        .select()
        .from(activity)
        .where(
          and(
            eq(activity.projectId, pid),
            eq(activity.entityType, "track"),
            inArray(activity.entityId, trackIds)
          )
        );
      expect(rows).toHaveLength(50);
      for (const row of rows) {
        expect(row.action).toBe("updated");
        expect(row.changes).toEqual({
          projectId: { from: suite.projectId, to: targetProjectId },
        });
      }
    }
  });
});

describe("bulk archive and unarchive", () => {
  let otherProjectId: number;
  let otherTrackId: number;
  let fixtureError: unknown = null;

  const requireFixture = () => {
    requireProject();
    if (fixtureError) {
      throw new Error(`bulk archive fixture failed: ${String(fixtureError)}`);
    }
  };

  beforeAll(async () => {
    if (suite.setUpFailed) return;
    try {
      const created = await request("owner", "/projects", {
        method: "POST",
        body: JSON.stringify({
          name: `Bulk Archive Other ${Date.now()}`,
          links: [],
        }),
      });
      otherProjectId = (await created.json()).id as number;

      const track = await request("owner", "/tracks", {
        method: "POST",
        body: JSON.stringify({
          title: "Archive Foreign Track",
          artists: [],
          projectId: otherProjectId,
        }),
      });
      otherTrackId = (await track.json()).id as number;
    } catch (error) {
      fixtureError = error;
    }
  });

  afterAll(async () => {
    if (otherProjectId == null) return;
    await request("owner", `/projects/${otherProjectId}`, { method: "DELETE" });
  });

  const setArchived = (
    verb: "archive" | "unarchive",
    selection: unknown,
    caller: Caller = "owner"
  ) =>
    request(caller, `/tracks/bulk/${verb}`, {
      method: "POST",
      body: JSON.stringify({ projectId: suite.projectId, selection }),
    });

  const archivedAtOf = async (ids: number[]) => {
    const rows = await db
      .select({ id: tracks.id, archivedAt: tracks.archivedAt })
      .from(tracks)
      .where(inArray(tracks.id, ids));
    return new Map(rows.map((row) => [row.id, row.archivedAt]));
  };

  const actionsOf = async (trackId: number) => {
    const feed = (await (
      await request(
        "owner",
        `/projects/${suite.projectId}/activity?entityType=track&entityId=${trackId}`
      )
    ).json()) as { action: string }[];
    return feed.map((row) => row.action);
  };

  it("archives idempotently, handles mixed selections, unarchives with activity, and filters all-matching", async () => {
    requireFixture();
    const a = await mkTrack("Archive A");
    const b = await mkTrack("Archive B");
    const hit = await mkTrack("Archive Filter Hit");
    const miss = await mkTrack("Archive Other Miss");
    await mkSession({ name: "Archive A 1", trackId: a });
    await mkSession({ name: "Archive A 2", trackId: a });

    const first = await setArchived("archive", { ids: [a] });
    expect(await first.json()).toEqual({ ids: [a], sessionCount: 2 });
    const firstStamp = (await archivedAtOf([a])).get(a);
    expect(firstStamp).toBeInstanceOf(Date);

    // Mixed selection only archives `b` and does not re-log `a`.
    const mixed = await setArchived("archive", { ids: [a, b] });
    expect(await mixed.json()).toEqual({ ids: [b], sessionCount: 0 });
    expect((await archivedAtOf([a])).get(a)).toEqual(firstStamp);
    expect(
      (await actionsOf(a)).filter((act) => act === "archived")
    ).toHaveLength(1);

    const unarchived = await setArchived("unarchive", { ids: [a] });
    expect(await unarchived.json()).toEqual({ ids: [a], sessionCount: 2 });
    expect((await archivedAtOf([a])).get(a)).toBeNull();
    expect(await (await setArchived("unarchive", { ids: [a] })).json()).toEqual(
      { ids: [], sessionCount: 0 }
    );

    const filtered = await setArchived("archive", {
      all: true,
      q: "Archive Filter Hit",
    });
    expect(await filtered.json()).toEqual({ ids: [hit], sessionCount: 0 });
    expect((await archivedAtOf([miss])).get(miss)).toBeNull();
  });

  it("ignores foreign-project ids and gates archive/unarchive by role", async () => {
    requireFixture();
    const own = await mkTrack("Archive Own");

    const res = await setArchived("archive", { ids: [own, otherTrackId] });
    expect(await res.json()).toEqual({ ids: [own], sessionCount: 0 });
    expect((await archivedAtOf([otherTrackId])).get(otherTrackId)).toBeNull();

    for (const verb of ["archive", "unarchive"] as const) {
      await expectAccess(
        "POST",
        `/tracks/bulk/${verb}`,
        { viewer: 403, editor: 200 },
        { projectId: suite.projectId, selection: { ids: [own] } }
      );
    }
  });
});

describe("archive scope in bulk selections", () => {
  it("reaches archived sessions by id and honours archived filter on select-all-matching", async () => {
    requireProject();
    const liveTrack = await mkTrack("ArchSel Live Track");
    const archivedTrack = await mkTrack("ArchSel Archived Track");
    await db
      .update(tracks)
      .set({ archivedAt: new Date() })
      .where(eq(tracks.id, archivedTrack));
    const live = await mkSession({ name: "ArchSel live", trackId: liveTrack });
    const archived = await mkSession({
      name: "ArchSel archived",
      trackId: archivedTrack,
    });
    const unlinked = await mkSession({ name: "ArchSel unlinked" });

    const byIds = await request("owner", "/sessions/bulk", {
      method: "PATCH",
      body: JSON.stringify({
        projectId: suite.projectId,
        selection: { ids: [archived.id, live.id] },
        patch: { daw: "logic-pro" },
      }),
    });
    expect(await byIds.json()).toMatchObject({ updated: 2 });

    const selectAll = (filters: Record<string, string> = {}) =>
      ENTITIES.session.list!.selectIds(
        suite.projectId,
        bulkSelectionSchema.parse({ all: true, q: "ArchSel", ...filters })
      );
    const sorted = (ids: number[]) => [...ids].sort((x, y) => x - y);
    expect(await selectAll()).toEqual(sorted([live.id, unlinked.id]));
    expect(await selectAll({ archived: "only" })).toEqual([archived.id]);
    expect(await selectAll({ archived: "include" })).toEqual(
      sorted([live.id, archived.id, unlinked.id])
    );
  });

  it("reaches archived tracks by id and skips them in all-matching unless requested", async () => {
    requireProject();
    const level = async (name: string) =>
      (await levelByName(suite.projectId, name))!.id;
    const priorityOf = async (trackId: number) =>
      (
        await db
          .select({ priorityId: tracks.priorityId })
          .from(tracks)
          .where(eq(tracks.id, trackId))
      )[0]?.priorityId;
    const patchPriority = async (
      selection: Record<string, unknown>,
      levelName: string
    ) =>
      request("owner", "/tracks/bulk", {
        method: "PATCH",
        body: JSON.stringify({
          projectId: suite.projectId,
          selection,
          patch: { priorityId: await level(levelName) },
        }),
      });

    const live = await mkTrack("BulkArcAll live");
    const archived = await mkTrack("BulkArcAll gone");
    await db
      .update(tracks)
      .set({ archivedAt: new Date() })
      .where(eq(tracks.id, archived));

    expect(
      await (await patchPriority({ all: true, q: "BulkArcAll" }, "High")).json()
    ).toMatchObject({ updated: 1 });
    expect(await priorityOf(live)).toBe(await level("High"));
    expect(await priorityOf(archived)).toBe(await level("None"));

    expect(
      await (
        await patchPriority(
          { all: true, q: "BulkArcAll", archived: "only" },
          "Low"
        )
      ).json()
    ).toMatchObject({ updated: 1 });
    expect(await priorityOf(archived)).toBe(await level("Low"));

    expect(
      await (await patchPriority({ ids: [archived] }, "High")).json()
    ).toMatchObject({ updated: 1 });
    expect(await priorityOf(archived)).toBe(await level("High"));
  });
});
