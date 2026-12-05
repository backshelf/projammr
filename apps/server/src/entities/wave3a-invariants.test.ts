import { describe, expect, it } from "bun:test";
import { and, eq, sql } from "drizzle-orm";
import { waitFor } from "@workspace/test/wait-for";
import { app } from "../app.js";
import { db } from "../db/index.js";
import { changeInstanceUser } from "../db/queries/instance-users.js";
import { setSessionLocalFilepath } from "../db/queries/repo-paths.js";
import { activity } from "../db/schema/activity.js";
import { projects } from "../db/schema/projects.js";
import { sessions } from "../db/schema/sessions.js";
import { trackAudios } from "../db/schema/tracks.js";
import { projectListenerCount } from "../lib/job-events.js";
import {
  baseUrl,
  cookieHeaders,
  setupSuite,
  trustedOrigin,
} from "../test/fixtures.js";
import { sseReader } from "../test/sse.js";

const suite = setupSuite("Wave 3A invariants");
const {
  request,
  mkTrack,
  mkCollection,
  mkSession,
  throwawayProject,
  uploadAsset,
} = suite;

function rawRequest(
  path: string,
  opts: {
    method?: string;
    cookie?: string;
    body?: unknown;
    signal?: AbortSignal;
  } = {}
) {
  const method = opts.method ?? "GET";
  const headers: Record<string, string> = {};
  if (opts.cookie) Object.assign(headers, cookieHeaders(opts.cookie));
  if (method !== "GET" && method !== "HEAD") headers.Origin = trustedOrigin;
  if (opts.body !== undefined) headers["Content-Type"] = "application/json";
  return app.request(`${baseUrl}${path}`, {
    method,
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    signal: opts.signal,
  });
}

describe("Wave 3A database & route invariants", () => {
  it("isolates dedupe_filepaths races in setSessionLocalFilepath via savepoint without aborting the outer transaction", async () => {
    suite.requireProject();
    const first = await mkSession({ name: "Savepoint First" });
    const second = await mkSession({ name: "Savepoint Second" });
    const sharedPath = `/studio/wave3a-${Date.now()}.als`;

    await setSessionLocalFilepath(
      db,
      first.id,
      suite.projectId,
      sharedPath,
      null
    );

    // Calling setSessionLocalFilepath inside a caller transaction when the path
    // is already taken must not abort the outer transaction (never 25P02), and
    // must keep `second.localFilepath` untouched.
    const txResult = await db.transaction(async (tx) => {
      await setSessionLocalFilepath(
        tx,
        second.id,
        suite.projectId,
        sharedPath,
        null
      );
      const [probe] = await tx
        .select({ id: projects.id })
        .from(projects)
        .where(eq(projects.id, suite.projectId));
      const [secondRow] = await tx
        .select({ localFilepath: sessions.localFilepath })
        .from(sessions)
        .where(eq(sessions.id, second.id));
      return {
        probeId: probe?.id,
        secondPath: secondRow?.localFilepath ?? null,
      };
    });

    expect(txResult.probeId).toBe(suite.projectId);
    expect(txResult.secondPath).toBeNull();
  });

  it("enforces Wave 3A DB NOT NULL constraints and drops sharelink_snapshot_track_audios.id", async () => {
    const columns = await db.execute<{ column_name: string }>(sql`
      select column_name
      from information_schema.columns
      where table_schema = 'public'
        and table_name = 'sharelink_snapshot_track_audios'
    `);
    expect(columns.rows.map((r) => r.column_name)).not.toContain("id");

    const nullability = await db.execute<{
      table_name: string;
      column_name: string;
      is_nullable: string;
    }>(sql`
      select table_name, column_name, is_nullable
      from information_schema.columns
      where table_schema = 'public'
        and (
          (table_name = 'members' and column_name in ('user_id', 'project_id'))
          or (table_name = 'session_attachments' and column_name in ('session_id', 'asset_id'))
          or (table_name = 'track_attachments' and column_name in ('track_id', 'asset_id'))
          or (table_name = 'collection_attachments' and column_name in ('collection_id', 'asset_id'))
          or (table_name = 'project_attachments' and column_name in ('project_id', 'asset_id'))
        )
    `);
    expect(nullability.rows).toHaveLength(10);
    for (const row of nullability.rows) {
      expect(row.is_nullable).toBe("NO");
    }
  });

  it("rejects invalid comment and status payloads at route boundaries", async () => {
    suite.requireProject();
    const trackId = await mkTrack("Comment & Status Validation");

    const blankComment = await request("editor", "/comments", {
      method: "POST",
      body: JSON.stringify({
        targetType: "track",
        targetId: trackId,
        content: "   ",
      }),
    });
    expect(blankComment.status).toBe(400);

    const created = await request("editor", "/comments", {
      method: "POST",
      body: JSON.stringify({
        targetType: "track",
        targetId: trackId,
        content: "Valid comment",
      }),
    });
    expect(created.status).toBe(201);
    const comment = (await created.json()) as { id: number };

    const blankEdit = await request("editor", `/comments/${comment.id}`, {
      method: "PATCH",
      body: JSON.stringify({ content: "   " }),
    });
    expect(blankEdit.status).toBe(400);

    const badHexStatus = await request("editor", "/statuses", {
      method: "POST",
      body: JSON.stringify({
        name: "Bad Hex",
        projectId: suite.projectId,
        colourHex: "invalid",
      }),
    });
    expect(badHexStatus.status).toBe(400);

    const badPctStatus = await request("editor", "/statuses", {
      method: "POST",
      body: JSON.stringify({
        name: "Bad Pct",
        projectId: suite.projectId,
        percentage: 150,
      }),
    });
    expect(badPctStatus.status).toBe(400);
  });

  it("distinguishes duplicate track vs duplicate trackNumber on collection add and rejects non-positive trackNumber", async () => {
    suite.requireProject();
    const colId = await mkCollection("Tracklist Conflicts");
    const t1 = await mkTrack("Opener");
    const t2 = await mkTrack("Second");

    const zeroNumber = await request("editor", `/collections/${colId}/tracks`, {
      method: "POST",
      body: JSON.stringify({ trackId: t1, trackNumber: 0 }),
    });
    expect(zeroNumber.status).toBe(400);

    const added = await request("editor", `/collections/${colId}/tracks`, {
      method: "POST",
      body: JSON.stringify({ trackId: t1, trackNumber: 1 }),
    });
    expect(added.status).toBe(200);

    const dupTrack = await request("editor", `/collections/${colId}/tracks`, {
      method: "POST",
      body: JSON.stringify({ trackId: t1, trackNumber: 2 }),
    });
    expect(dupTrack.status).toBe(409);
    expect(await dupTrack.text()).toContain("already in this collection");

    const dupNumber = await request("editor", `/collections/${colId}/tracks`, {
      method: "POST",
      body: JSON.stringify({ trackId: t2, trackNumber: 1 }),
    });
    expect(dupNumber.status).toBe(409);
    expect(await dupNumber.text()).toContain("Track number 1 is already taken");

    const addedSecond = await request(
      "editor",
      `/collections/${colId}/tracks`,
      {
        method: "POST",
        body: JSON.stringify({ trackId: t2, trackNumber: 2 }),
      }
    );
    expect(addedSecond.status).toBe(200);

    const logs = await db
      .select({ changes: activity.changes })
      .from(activity)
      .where(
        and(
          eq(activity.entityType, "collection"),
          eq(activity.entityId, colId),
          eq(activity.action, "updated")
        )
      );
    expect(logs.length).toBeGreaterThanOrEqual(2);
    expect(logs.at(-1)?.changes).toEqual({
      tracks: { from: ["Opener"], to: ["Opener", "Second"] },
    });
  });

  it("closes open SSE job streams promptly when a member is removed, disabled, or the project is deleted", async () => {
    // 1. Member removal closes stream
    const removalProject = await throwawayProject("SSE Removal");
    const removalAbort = new AbortController();
    try {
      const res = await rawRequest(
        `/projects/${removalProject.id}/jobs/events`,
        {
          cookie: removalProject.editor.cookie,
          signal: removalAbort.signal,
        }
      );
      expect(res.status).toBe(200);
      const events = sseReader(res.body!);
      expect((await events.next()).event).toBe("snapshot");

      const kicked = await rawRequest(
        `/projects/${removalProject.id}/members/${removalProject.editor.userId}`,
        { method: "DELETE", cookie: removalProject.owner.cookie }
      );
      expect(kicked.status).toBe(204);

      await waitFor(() =>
        expect(projectListenerCount(removalProject.id)).toBe(0)
      );
    } finally {
      removalAbort.abort();
    }

    // 2. Account disable closes stream
    const disableProject = await throwawayProject("SSE Disable");
    const disableAbort = new AbortController();
    try {
      const res = await rawRequest(
        `/projects/${disableProject.id}/jobs/events`,
        {
          cookie: disableProject.editor.cookie,
          signal: disableAbort.signal,
        }
      );
      expect(res.status).toBe(200);
      const events = sseReader(res.body!);
      expect((await events.next()).event).toBe("snapshot");

      await changeInstanceUser(
        disableProject.editor.userId,
        { disabled: true },
        disableProject.owner.userId
      );

      await waitFor(() =>
        expect(projectListenerCount(disableProject.id)).toBe(0)
      );
    } finally {
      disableAbort.abort();
      await changeInstanceUser(
        disableProject.editor.userId,
        { disabled: false },
        disableProject.owner.userId
      );
    }

    // 3. Project deletion closes stream
    const deleteProjectFixture = await throwawayProject("SSE Project Delete");
    const deleteAbort = new AbortController();
    try {
      const res = await rawRequest(
        `/projects/${deleteProjectFixture.id}/jobs/events`,
        {
          cookie: deleteProjectFixture.editor.cookie,
          signal: deleteAbort.signal,
        }
      );
      expect(res.status).toBe(200);
      const events = sseReader(res.body!);
      expect((await events.next()).event).toBe("snapshot");

      const deleted = await rawRequest(`/projects/${deleteProjectFixture.id}`, {
        method: "DELETE",
        cookie: deleteProjectFixture.owner.cookie,
      });
      expect(deleted.status).toBe(204);

      await waitFor(() =>
        expect(projectListenerCount(deleteProjectFixture.id)).toBe(0)
      );
    } finally {
      deleteAbort.abort();
    }
  });

  it("enforces target-project checks on empty /bulk/move and /bulk/move/preview and supports generic /:id/move", async () => {
    const source = await throwawayProject("BulkMove Source");
    const foreignTarget = await throwawayProject("BulkMove Foreign");
    const allowedTarget = await throwawayProject("BulkMove Target");

    const inviteRes = await rawRequest(
      `/projects/${allowedTarget.id}/invites`,
      {
        method: "POST",
        cookie: allowedTarget.owner.cookie,
        body: { email: source.editor.email, role: "editor" },
      }
    );
    expect(inviteRes.status).toBe(201);
    const { token: inviteToken } = (await inviteRes.json()) as {
      token: string;
    };
    const acceptRes = await rawRequest(`/invites/${inviteToken}/accept`, {
      method: "POST",
      cookie: source.editor.cookie,
    });
    expect(acceptRes.status).toBe(200);

    const emptySelection = {
      all: true,
      q: "no-matching-track-wave3a-empty",
    };

    for (const path of ["/tracks/bulk/move", "/tracks/bulk/move/preview"]) {
      const sameProject = await rawRequest(path, {
        method: "POST",
        cookie: source.editor.cookie,
        body: {
          projectId: source.id,
          selection: emptySelection,
          targetProjectId: source.id,
        },
      });
      expect(sameProject.status).toBe(400);

      const forbiddenTarget = await rawRequest(path, {
        method: "POST",
        cookie: source.editor.cookie,
        body: {
          projectId: source.id,
          selection: emptySelection,
          targetProjectId: foreignTarget.id,
        },
      });
      expect(forbiddenTarget.status).toBe(403);

      const validEmpty = await rawRequest(path, {
        method: "POST",
        cookie: source.editor.cookie,
        body: {
          projectId: source.id,
          selection: emptySelection,
          targetProjectId: allowedTarget.id,
        },
      });
      expect(validEmpty.status).toBe(200);
    }

    // Generic POST /:id/move works for tracks, collections, and sessions
    const createdTrack = await rawRequest("/tracks", {
      method: "POST",
      cookie: source.editor.cookie,
      body: { title: "Generic Move Track", artists: [], projectId: source.id },
    });
    expect(createdTrack.status).toBe(201);
    const { id: trackId } = (await createdTrack.json()) as { id: number };
    const movedTrack = await rawRequest(`/tracks/${trackId}/move`, {
      method: "POST",
      cookie: source.editor.cookie,
      body: { projectId: allowedTarget.id },
    });
    expect(movedTrack.status).toBe(200);
    expect(((await movedTrack.json()) as { projectId: number }).projectId).toBe(
      allowedTarget.id
    );

    const createdCol = await rawRequest("/collections", {
      method: "POST",
      cookie: source.editor.cookie,
      body: { title: "Generic Move Collection", projectId: source.id },
    });
    expect(createdCol.status).toBe(201);
    const { id: colId } = (await createdCol.json()) as { id: number };
    const movedCol = await rawRequest(`/collections/${colId}/move`, {
      method: "POST",
      cookie: source.editor.cookie,
      body: { projectId: allowedTarget.id },
    });
    expect(movedCol.status).toBe(200);
    expect(((await movedCol.json()) as { projectId: number }).projectId).toBe(
      allowedTarget.id
    );

    const createdSession = await rawRequest("/sessions", {
      method: "POST",
      cookie: source.editor.cookie,
      body: {
        name: "Generic Move Session",
        daw: "ableton",
        projectId: source.id,
      },
    });
    expect(createdSession.status).toBe(201);
    const { id: sessionId } = (await createdSession.json()) as { id: number };
    const movedSession = await rawRequest(`/sessions/${sessionId}/move`, {
      method: "POST",
      cookie: source.editor.cookie,
      body: { projectId: allowedTarget.id },
    });
    expect(movedSession.status).toBe(200);
    expect(
      ((await movedSession.json()) as { projectId: number }).projectId
    ).toBe(allowedTarget.id);
  });

  it("deletes snapshot sharelinks when their collection is deleted", async () => {
    suite.requireProject();
    const colId = await mkCollection("Snapshot Share Delete");
    const trackId = await mkTrack("Snapshot Track");
    const asset = await uploadAsset("snapshot-track.jpeg");
    await db
      .insert(trackAudios)
      .values({ trackId, assetId: asset.id, version: 1, isPrimary: true });
    const linked = await request("editor", `/collections/${colId}/tracks`, {
      method: "POST",
      body: JSON.stringify({ trackId, trackNumber: 1 }),
    });
    expect(linked.status).toBe(200);

    const created = await request("editor", "/share/snapshot", {
      method: "POST",
      body: JSON.stringify({
        entityType: "collection",
        entityId: colId,
      }),
    });
    expect(created.status).toBe(201);
    const { token } = (await created.json()) as { token: string };

    const del = await request("editor", `/collections/${colId}`, {
      method: "DELETE",
    });
    expect(del.status).toBe(204);

    const readAfter = await rawRequest(`/share/${token}`);
    expect(readAfter.status).toBe(404);
  });

  it("ignores sort=trackNumber when no collection filter is provided on /tracks/paginated", async () => {
    suite.requireProject();
    await mkTrack("Unscoped TrackNumber Sort");

    const res = await request(
      "viewer",
      `/projects/${suite.projectId}/tracks/paginated?sort=trackNumber.asc`
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { rows: { id: number }[] };
    expect(body.rows.length).toBeGreaterThan(0);
  });
});
