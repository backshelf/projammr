import { describe, expect, it } from "bun:test";
import { and, eq } from "drizzle-orm";
import { app } from "../app.js";
import { db } from "../db/index.js";
import { activity } from "../db/schema/activity.js";
import { sessions } from "../db/schema/sessions.js";
import { tracks } from "../db/schema/tracks.js";
import { createCustomField, fieldKey } from "../db/queries/custom-fields.js";
import { withProjectPolicyForTest } from "../db/queries/project-policy.js";
import { ENTITIES } from "./index.js";
import {
  bulkMoveSessions,
  bulkUpdateSessions,
  createSession,
  sessionMovesSchema,
} from "./session/queries.js";
import { baseUrl, setupSuite, trustedOrigin } from "../test/fixtures.js";

const suite = setupSuite("Wave 2B entity and route invariants");
const { requireProject, request, mkTrack, mkCollection, mkSession, owner } =
  suite;

describe("server-entities-and-routes-04: bulkUpdateSessions one_main & localFilepath", () => {
  it("omits main and localFilepath from session bulk patch schema and normalizes main=false on trackId reassignment", async () => {
    requireProject();
    const trackA = await mkTrack("Bulk Main A");
    const trackB = await mkTrack("Bulk Main B");
    const trackTarget = await mkTrack("Bulk Main Target");

    const sessionA = (
      await mkSession({ name: "Main A", trackId: trackA, main: true })
    ).id;
    const sessionB = (
      await mkSession({ name: "Main B", trackId: trackB, main: true })
    ).id;
    const existingTargetMain = (
      await mkSession({
        name: "Target Main",
        trackId: trackTarget,
        main: true,
      })
    ).id;

    const parsed = ENTITIES.session.list!.patchSchema.parse({
      trackId: trackTarget,
      main: true,
      localFilepath: "/should/be/stripped.als",
    }) as Record<string, unknown>;
    expect(parsed.main).toBeUndefined();
    expect(parsed.localFilepath).toBeUndefined();

    // Reassigning multiple main sessions to a track that already has a main
    // must succeed without a 23505 unique violation and preserve the target's main.
    const res = await bulkUpdateSessions(
      suite.projectId,
      { ids: [sessionA, sessionB, existingTargetMain] },
      { trackId: trackTarget, main: true, localFilepath: "/ignored.als" },
      owner.userId
    );
    expect(res.updated).toBe(3);

    const rows = await db
      .select({
        id: sessions.id,
        trackId: sessions.trackId,
        main: sessions.main,
        localFilepath: sessions.localFilepath,
      })
      .from(sessions)
      .where(eq(sessions.trackId, trackTarget));

    const byId = new Map(rows.map((r) => [r.id, r]));
    expect(byId.get(existingTargetMain)?.main).toBe(true);
    expect(byId.get(sessionA)?.main).toBe(false);
    expect(byId.get(sessionB)?.main).toBe(false);
    expect(byId.get(sessionA)?.localFilepath).not.toBe("/ignored.als");
  });
});

describe("server-entities-and-routes-05: strict positive int4 and epoch validation", () => {
  it("rejects floats, negatives, zero, and int4 overflows on attachments, parent images, track numbers, session moves, and asset uploads", async () => {
    requireProject();
    const trackId = await mkTrack("Validation Track");
    const collectionId = await mkCollection("Validation Collection");
    await request("owner", `/collections/${collectionId}/tracks`, {
      method: "POST",
      body: JSON.stringify({ trackId }),
    });

    // POST /tracks/:id/attachments
    for (const assetId of [0, -1, 1.5, 2_147_483_648]) {
      const res = await request("owner", `/tracks/${trackId}/attachments`, {
        method: "POST",
        body: JSON.stringify({ assetId }),
      });
      expect(res.status, `attachment assetId=${assetId}`).toBe(400);
    }

    // PUT /images/parent/:kind/:parentId
    for (const imageId of [0, -1, 1.5, 2_147_483_648, "", "5"]) {
      const res = await request("owner", `/images/parent/track/${trackId}`, {
        method: "PUT",
        body: JSON.stringify({ imageId }),
      });
      expect(res.status, `parent imageId=${String(imageId)}`).toBe(400);
    }

    // PATCH /collections/:id/tracks/:trackId/number
    for (const trackNumber of [0, -2, 1.5, 2_147_483_648]) {
      const res = await request(
        "owner",
        `/collections/${collectionId}/tracks/${trackId}/number`,
        {
          method: "PATCH",
          body: JSON.stringify({ trackNumber }),
        }
      );
      expect(res.status, `trackNumber=${trackNumber}`).toBe(400);
    }

    // sessionMovesSchema
    expect(
      sessionMovesSchema.safeParse({
        moves: [{ sessionId: 1.5, trackId: null }],
      }).success
    ).toBe(false);
    expect(
      sessionMovesSchema.safeParse({
        moves: [{ sessionId: 1, trackId: -1 }],
      }).success
    ).toBe(false);
    expect(
      sessionMovesSchema.safeParse({
        moves: [{ sessionId: 2_147_483_648, trackId: null }],
      }).success
    ).toBe(false);

    // POST /assets/upload with invalid epoch timestamps and invalid projectId
    for (const badEpoch of ["", "   ", "not-a-date", "1e20"]) {
      const form = new FormData();
      form.append(
        "file",
        new File(["hello"], "note.txt", { type: "text/plain" })
      );
      form.append("projectId", String(suite.projectId));
      form.append("localFileCreatedAt", badEpoch);
      const res = await app.request(`${baseUrl}/assets/upload`, {
        method: "POST",
        headers: { Cookie: owner.cookie, Origin: trustedOrigin },
        body: form,
      });
      expect(
        res.status,
        `asset localFileCreatedAt=${JSON.stringify(badEpoch)}`
      ).toBe(400);
    }

    // Sanity check: valid upload with valid epoch ms succeeds and preserves timestamp
    const epochMs = 1_700_000_000_000;
    const validForm = new FormData();
    validForm.append(
      "file",
      new File(["hello"], "valid.txt", { type: "text/plain" })
    );
    validForm.append("projectId", String(suite.projectId));
    validForm.append("localFileCreatedAt", String(epochMs));
    const validRes = await app.request(`${baseUrl}/assets/upload`, {
      method: "POST",
      headers: { Cookie: owner.cookie, Origin: trustedOrigin },
      body: validForm,
    });
    expect(validRes.status).toBe(201);
    const uploaded = (await validRes.json()) as {
      id: number;
      localFileCreatedAt: string | null;
    };
    expect(uploaded.localFileCreatedAt).toBe(new Date(epochMs).toISOString());
    await request("owner", `/assets/${uploaded.id}`, { method: "DELETE" });
  });
});

describe("server-entities-and-routes-06: atomic withCustomFields, updatedAt bump, and merged bulk activity", () => {
  it("rolls back entity create and update atomically when setValues fails", async () => {
    requireProject();
    const field = await createCustomField(suite.projectId, {
      kind: "track",
      name: "Atomic Rating",
      type: "number",
    });
    const key = fieldKey(field.id);

    // Invalid custom field key on create must roll back the track row.
    const markerTitle = `Atomic Rollback ${crypto.randomUUID()}`;
    await expect(
      ENTITIES.track.create(
        {
          title: markerTitle,
          projectId: suite.projectId,
          fields: { cf_9999999: "nope" },
        },
        { userId: owner.userId }
      )
    ).rejects.toThrow();

    const leftover = await db
      .select({ id: tracks.id })
      .from(tracks)
      .where(
        and(
          eq(tracks.projectId, suite.projectId),
          eq(tracks.title, markerTitle)
        )
      );
    expect(leftover).toHaveLength(0);

    // Invalid custom field value on update must roll back the column change too.
    const trackId = await mkTrack("Before Atomic Update");
    await expect(
      ENTITIES.track.update(trackId, {
        title: "Should Not Commit",
        fields: { [key]: "not-a-number" },
      })
    ).rejects.toThrow();

    const afterFailedUpdate = (await ENTITIES.track.row(
      trackId
    )) as unknown as {
      title: string;
    };
    expect(afterFailedUpdate.title).toBe("Before Atomic Update");
  });

  it("bumps updatedAt on fields-only PATCH and merges column + field bulk updates into one activity row", async () => {
    requireProject();
    const field = await createCustomField(suite.projectId, {
      kind: "track",
      name: "Mix Stage",
      type: "text",
    });
    const key = fieldKey(field.id);
    const trackId = await mkTrack("UpdatedAt Track");

    const oldDate = new Date("2020-01-01T00:00:00.000Z");
    await db
      .update(tracks)
      .set({ updatedAt: oldDate })
      .where(eq(tracks.id, trackId));

    const patched = (await ENTITIES.track.update(trackId, {
      fields: { [key]: "rough" },
    })) as unknown as { updatedAt: Date; fields: Record<string, unknown> };
    expect(patched.fields[key]).toBe("rough");
    expect(patched.updatedAt.getTime()).toBeGreaterThan(oldDate.getTime());

    // Clear prior activity on this track so we can verify exactly one merged row.
    await db
      .delete(activity)
      .where(
        and(eq(activity.entityType, "track"), eq(activity.entityId, trackId))
      );

    await db
      .update(tracks)
      .set({ updatedAt: oldDate })
      .where(eq(tracks.id, trackId));

    const bulk = await ENTITIES.track.list!.bulkUpdate(
      suite.projectId,
      { ids: [trackId] },
      { explicit: true, fields: { [key]: "mastered" } },
      owner.userId
    );
    expect(bulk.updated).toBe(1);

    const [rowAfterBulk] = await db
      .select({ updatedAt: tracks.updatedAt, explicit: tracks.explicit })
      .from(tracks)
      .where(eq(tracks.id, trackId));
    expect(rowAfterBulk!.explicit).toBe(true);
    expect(rowAfterBulk!.updatedAt.getTime()).toBeGreaterThan(
      oldDate.getTime()
    );

    const rows = await db
      .select()
      .from(activity)
      .where(
        and(eq(activity.entityType, "track"), eq(activity.entityId, trackId))
      );
    expect(rows).toHaveLength(1);
    const changes = rows[0]!.changes as Record<string, unknown>;
    expect(changes.explicit).toEqual({ from: false, to: true });
    expect(changes[key]).toEqual({ from: "rough", to: "mastered" });
  });
});

describe("server-entities-and-routes-07 & SEAM-06: session concurrency, bulkMove validation, and session sort keys", () => {
  it("serializes concurrent createSession calls on the same track when newSessionMain is enabled without spurious 409", async () => {
    requireProject();
    const trackId = await mkTrack("Concurrent Sessions Track");

    const created = await withProjectPolicyForTest(
      suite.projectId,
      { defaults: { newSessionMain: true } },
      () =>
        Promise.all([
          createSession({
            name: "Concurrent A",
            daw: "ableton",
            projectId: suite.projectId,
            trackId,
          }),
          createSession({
            name: "Concurrent B",
            daw: "ableton",
            projectId: suite.projectId,
            trackId,
          }),
          createSession({
            name: "Concurrent C",
            daw: "ableton",
            projectId: suite.projectId,
            trackId,
          }),
        ])
    );

    expect(created).toHaveLength(3);
    const stored = await db
      .select({ id: sessions.id, main: sessions.main })
      .from(sessions)
      .where(eq(sessions.trackId, trackId));
    expect(stored).toHaveLength(3);
    expect(stored.filter((s) => s.main)).toHaveLength(1);
  });

  it("rejects duplicate sessionIds and multiple main=true moves to the same track in bulkMoveSessions", async () => {
    requireProject();
    const trackId = await mkTrack("Bulk Move Target");
    const s1 = (await mkSession({ name: "Move S1" })).id;
    const s2 = (await mkSession({ name: "Move S2" })).id;

    await expect(
      bulkMoveSessions(
        [
          { sessionId: s1, trackId, main: false },
          { sessionId: s1, trackId, main: false },
        ],
        suite.projectId,
        owner.userId
      )
    ).rejects.toMatchObject({ status: 400 });

    await expect(
      bulkMoveSessions(
        [
          { sessionId: s1, trackId, main: true },
          { sessionId: s2, trackId, main: true },
        ],
        suite.projectId,
        owner.userId
      )
    ).rejects.toMatchObject({ status: 400 });
  });

  it("sorts sessions by daw and camelCase localFileUpdatedAt (SEAM-06)", async () => {
    requireProject();
    expect(ENTITIES.session.list!.sortColumns).toContain("daw");
    expect(ENTITIES.session.list!.sortColumns).toContain("localFileUpdatedAt");
    expect(ENTITIES.session.list!.sortColumns).not.toContain(
      "LocalFileUpdatedAt"
    );

    const sOld = (
      await mkSession({
        name: "Old Session",
        daw: "logic",
        localFileUpdatedAt: new Date("2025-01-01T00:00:00.000Z").getTime(),
      })
    ).id;
    const sNew = (
      await mkSession({
        name: "New Session",
        daw: "ableton",
        localFileUpdatedAt: new Date("2026-06-01T00:00:00.000Z").getTime(),
      })
    ).id;

    const byDaw = await request(
      "owner",
      `/projects/${suite.projectId}/sessions/paginated?sort=daw.asc`
    );
    expect(byDaw.status).toBe(200);
    const dawRows = ((await byDaw.json()) as { rows: { id: number }[] }).rows;
    expect(dawRows.findIndex((r) => r.id === sNew)).toBeLessThan(
      dawRows.findIndex((r) => r.id === sOld)
    );

    const byUpdated = await request(
      "owner",
      `/projects/${suite.projectId}/sessions/paginated?sort=localFileUpdatedAt.desc`
    );
    expect(byUpdated.status).toBe(200);
    const updatedRows = ((await byUpdated.json()) as { rows: { id: number }[] })
      .rows;
    expect(updatedRows.findIndex((r) => r.id === sNew)).toBeLessThan(
      updatedRows.findIndex((r) => r.id === sOld)
    );
  });

  it("cleans up stored assets on project delete read inside the delete transaction", async () => {
    const res = await request("owner", "/projects", {
      method: "POST",
      body: JSON.stringify({
        name: "Temp Delete Project",
        description: [],
        links: [],
      }),
    });
    expect(res.status).toBe(201);
    const { id: tempProjectId } = (await res.json()) as { id: number };
    const form = new FormData();
    form.append("file", new File(["temp"], "temp.txt", { type: "text/plain" }));
    form.append("projectId", String(tempProjectId));
    const up = await app.request(`${baseUrl}/assets/upload`, {
      method: "POST",
      headers: { Cookie: owner.cookie, Origin: trustedOrigin },
      body: form,
    });
    expect(up.status).toBe(201);

    const del = await request("owner", `/projects/${tempProjectId}`, {
      method: "DELETE",
    });
    expect(del.status).toBe(204);
  });
});
