import { existsSync } from "node:fs";
import { and, eq, inArray } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "bun:test";
import { diffSaves, type DiffChip } from "@workspace/session-diff";
import { waitFor } from "@workspace/test/wait-for";
import { app } from "../../app.js";
import { db } from "../../db/index.js";
import { invalidateMembershipCache } from "../../db/queries/authorization.js";
import { getJob } from "../../db/queries/jobs.js";
import {
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
} from "../../db/queries/pagination.js";
import { withProjectPolicyForTest } from "../../db/queries/project-policy.js";
import { MAX_SEARCH_LIMIT } from "../../db/queries/search.js";
import { recordRevisions } from "../../db/queries/saves.js";
import { activity } from "../../db/schema/activity.js";
import { assets } from "../../db/schema/assets.js";
import { collections, collectionTracks } from "../../db/schema/collections.js";
import { images } from "../../db/schema/images.js";
import { jobs } from "../../db/schema/jobs.js";
import { invites, members, projects } from "../../db/schema/projects.js";
import type { SessionSample } from "../../db/schema/samples.js";
import { savedViews } from "../../db/schema/saved-views.js";
import { saves } from "../../db/schema/saves.js";
import { sessions } from "../../db/schema/sessions.js";
import { trackAudios, tracks } from "../../db/schema/tracks.js";
import { IDLE_TIMEOUT_SECONDS } from "../../lib/connections.js";
import { variantKeys } from "../../lib/images.js";
import { projectListenerCount, publishJob } from "../../lib/job-events.js";
import {
  setStorageBackend,
  storageBackend,
  type StorageBackend,
} from "../../lib/storage.js";
import type { Actor } from "../../test/fixtures.js";
import {
  baseUrl,
  cookieHeaders,
  fakeWav,
  onDiskPath,
  setupSuite,
  signUpAndSignIn,
  testImage,
  trustedOrigin,
} from "../../test/fixtures.js";
import { makeAudible, settleJobs } from "../../test/media.js";
import { sseReader } from "../../test/sse.js";
import {
  QUIET_LIMIT,
  TODAY_RENDER_LIMIT,
  TODAY_SAVE_LIMIT,
} from "./queries.js";

/** A minimal BlockNote document holding a single paragraph of text. */
function paragraphDoc(text: string): Record<string, unknown>[] {
  return [{ type: "paragraph", content: [{ type: "text", text }] }];
}

const suite = setupSuite("Project");
const {
  owner,
  editor,
  viewer,
  requireProject,
  request,
  requestAs,
  expectAccess,
  seedMember,
  throwawayProject,
  mkTrack,
  mkCollection,
  mkSession,
  mkStatus,
  uploadAsset,
} = suite;

/** A project's priority levels by name, as its scale route lists them. */
async function levelIds(
  projectId = suite.projectId,
  as: Actor = owner
): Promise<Record<string, number>> {
  const res = await requestAs(as, `/projects/${projectId}/priorities`);
  const levels = (await res.json()) as { id: number; name: string }[];
  return Object.fromEntries(levels.map((level) => [level.name, level.id]));
}

describe("shared project setup", () => {
  it("creates the project and makes its creator an owner", async () => {
    requireProject();
    expect(suite.projectId).toBeTypeOf("number");

    const roster = await (
      await request("owner", `/projects/${suite.projectId}/members`)
    ).json();
    expect(
      roster.find((m: { userId: string }) => m.userId === owner.userId)?.role
    ).toBe("owner");
  });

  it("rejects unauthenticated and non-member callers on every mount", async () => {
    requireProject();

    // One representative path per mounted router, so a router mounted without
    // the authenticated/authorizeProject pair is caught here.
    const mounts: [string, string][] = [
      ["GET", `/projects/${suite.projectId}`],
      ["GET", `/projects/${suite.projectId}/tracks/summary`],
      ["GET", `/assets/project/${suite.projectId}`],
      ["GET", `/images/project/${suite.projectId}`],
      ["GET", `/projects/${suite.projectId}/invites`],
    ];

    for (const [method, path] of mounts) {
      const anon = await request("anonymous", path, { method });
      expect(anon.status, `${method} ${path} anonymous`).toBe(401);
      const stranger = await request("outsider", path, { method });
      expect(stranger.status, `${method} ${path} outsider`).toBe(404);
    }
  });

  it("answers an outsider the same 404 a nonexistent project id gets, never 403", async () => {
    requireProject();

    const forReal = await request("outsider", `/projects/${suite.projectId}`);
    const forMissing = await request("outsider", "/projects/999999999");

    expect(forReal.status).toBe(404);
    expect(forMissing.status).toBe(404);
    const { error: realError } = (await forReal.json()) as { error: string };
    const { error: missingError } = (await forMissing.json()) as {
      error: string;
    };
    expect(realError).toBe(missingError);
  });

  it("accepts a Bearer token and rejects a request with no credentials", async () => {
    requireProject();

    // The scanner's auth path: a raw sign-in token, no session cookie.
    const bearer = await app.request(`${baseUrl}/me/projects`, {
      headers: { Authorization: `Bearer ${owner.token}` },
    });
    expect(bearer.status).toBe(200);

    const anon = await app.request(`${baseUrl}/me/projects`);
    expect(anon.status).toBe(401);
  });
});

describe("projects", () => {
  it("reads the project and its child collections for a member", async () => {
    requireProject();

    const project = await request("viewer", `/projects/${suite.projectId}`);
    expect(project.status).toBe(200);
    const projectBody = await project.json();
    expect(projectBody.id).toBe(suite.projectId);
    expect(projectBody.role).toBe("viewer");

    const asOwner = await (
      await request("owner", `/projects/${suite.projectId}`)
    ).json();
    expect(asOwner.role).toBe("owner");

    for (const child of [
      "collections/summary",
      "statuses",
      "tracks/summary",
      "sessions",
    ]) {
      const res = await request(
        "viewer",
        `/projects/${suite.projectId}/${child}`
      );
      expect(res.status, `GET /projects/:id/${child}`).toBe(200);
      expect(Array.isArray(await res.json())).toBe(true);
    }
  });

  it("gates project reads, writes, and deletion by role", async () => {
    requireProject();

    await expectAccess(
      "GET",
      `/projects/${suite.projectId}`,
      { viewer: 200, editor: 200, owner: 200 },
      undefined,
      (body, caller) => {
        const project = body as { id: number; role: string };
        // The row each role gets back is this project, at their own rank — a
        // 200 carrying another tenant's project would pass on status alone.
        expect(project.id).toBe(suite.projectId);
        expect(project.role).toBe(caller);
      }
    );

    await expectAccess(
      "PATCH",
      `/projects/${suite.projectId}`,
      { viewer: 403, editor: 200 },
      { description: paragraphDoc("edited by an editor") },
      (body) => {
        const project = body as {
          id: number;
          description: Record<string, unknown>[];
        };
        expect(project.id).toBe(suite.projectId);
        expect(project.description).toEqual(
          paragraphDoc("edited by an editor")
        );
      }
    );

    // Deletion is owner-only, so an editor is refused. The owner's delete is
    // left to afterAll — asserting it here would destroy the shared project.
    const editorDelete = await request(
      "editor",
      `/projects/${suite.projectId}`,
      {
        method: "DELETE",
      }
    );
    expect(editorDelete.status).toBe(403);
    const viewerDelete = await request(
      "viewer",
      `/projects/${suite.projectId}`,
      {
        method: "DELETE",
      }
    );
    expect(viewerDelete.status).toBe(403);
  });

  it("patches only the fields the body names", async () => {
    requireProject();
    // Its own project: a patch here would otherwise change the row every other
    // test in this file reads.
    const other = await suite.throwawayProject("Patchable");
    const before = await (
      await requestAs(other.owner, `/projects/${other.id}`)
    ).json();

    const links = [{ name: "Drive", url: "https://drive.test/folder" }];
    const description = paragraphDoc("Notes for the record");
    const patched = await requestAs(other.owner, `/projects/${other.id}`, {
      method: "PATCH",
      body: JSON.stringify({ description, links }),
    });
    expect(patched.status).toBe(200);

    const after = await patched.json();
    expect(after.description).toEqual(description);
    expect(after.links).toEqual(links);
    expect(after.name).toBe(before.name);
    expect(after.image).toBe(before.image);
    expect(after.createdAt).toBe(before.createdAt);

    // The block document round-trips through a fresh read, not just the
    // PATCH response.
    const reread = await (
      await requestAs(other.owner, `/projects/${other.id}`)
    ).json();
    expect(reread.description).toEqual(description);
  });

  it("ignores a patch key the edit schema does not name", async () => {
    requireProject();
    const other = await suite.throwawayProject("Unpatchable");
    const before = await (
      await requestAs(other.owner, `/projects/${other.id}`)
    ).json();

    const patched = await requestAs(other.owner, `/projects/${other.id}`, {
      method: "PATCH",
      body: JSON.stringify({
        name: "Renamed",
        id: before.id + 10_000,
        createdAt: "1999-01-01T00:00:00.000Z",
      }),
    });
    expect(patched.status).toBe(200);

    const after = await patched.json();
    expect(after.name).toBe("Renamed");
    expect(after.id).toBe(other.id);
    expect(after.createdAt).toBe(before.createdAt);
  });

  it("refuses a link that is not a url", async () => {
    requireProject();
    const other = await suite.throwawayProject("Bad Links");

    const patched = await requestAs(other.owner, `/projects/${other.id}`, {
      method: "PATCH",
      body: JSON.stringify({ links: [{ name: "Drive", url: "not-a-url" }] }),
    });
    expect(patched.status).toBe(400);
  });

  it("refuses project links with non-http(s) schemes and accepts http and https", async () => {
    requireProject();
    const other = await suite.throwawayProject("Link Schemes");

    for (const url of [
      "javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "ftp://files.example.com/stems.zip",
    ]) {
      const created = await request("owner", "/projects", {
        method: "POST",
        body: JSON.stringify({
          name: `Bad Scheme ${Date.now()}`,
          links: [{ name: "Bad", url }],
        }),
      });
      expect(created.status, `POST ${url}`).toBe(400);

      const patched = await requestAs(other.owner, `/projects/${other.id}`, {
        method: "PATCH",
        body: JSON.stringify({ links: [{ name: "Bad", url }] }),
      });
      expect(patched.status, `PATCH ${url}`).toBe(400);
    }

    const validLinks = [
      { name: "HTTPS", url: "https://drive.test/folder" },
      { name: "HTTP", url: "http://example.com/notes" },
    ];
    const ok = await requestAs(other.owner, `/projects/${other.id}`, {
      method: "PATCH",
      body: JSON.stringify({ links: validLinks }),
    });
    expect(ok.status).toBe(200);
    expect((await ok.json()).links).toEqual(validLinks);
  });

  it("attaches an asset to the project for an editor but not a viewer", async () => {
    requireProject();
    const asset = await uploadAsset("project-attachment.jpeg");

    await expectAccess(
      "POST",
      `/projects/${suite.projectId}/attachments`,
      { viewer: 403, editor: 201 },
      { assetId: asset.id }
    );

    const project = await (
      await request("owner", `/projects/${suite.projectId}`)
    ).json();
    expect(
      project.attachments.some((a: { id: number }) => a.id === asset.id)
    ).toBe(true);
  });

  it("409s attaching the same asset to a project twice", async () => {
    requireProject();
    const asset = await uploadAsset("project-attachment-twice.jpeg");
    const attach = () =>
      request("owner", `/projects/${suite.projectId}/attachments`, {
        method: "POST",
        body: JSON.stringify({ assetId: asset.id }),
      });

    expect((await attach()).status).toBe(201);
    expect((await attach()).status).toBe(409);
  });

  it("lists only the caller's own projects on /me/projects", async () => {
    requireProject();

    const mine = await (await request("owner", "/me/projects")).json();
    expect(mine.some((p: { id: number }) => p.id === suite.projectId)).toBe(
      true
    );

    const theirs = await (await request("outsider", "/me/projects")).json();
    expect(theirs.some((p: { id: number }) => p.id === suite.projectId)).toBe(
      false
    );
  });

  it("reports trackCount and lastActivityAt on /me/projects", async () => {
    const { id: freshProjectId, owner: freshOwner } =
      await throwawayProject("HomeList");

    // Creating the project itself logs a `created` activity row; clear it so
    // the "no activity" case is genuinely empty rather than freshly seeded.
    await db.delete(activity).where(eq(activity.projectId, freshProjectId));

    const beforeTrack = await (
      await requestAs(freshOwner, "/me/projects")
    ).json();
    expect(
      beforeTrack.find((p: { id: number }) => p.id === freshProjectId)
    ).toMatchObject({ trackCount: 0, lastActivityAt: null });

    const created = await app.request(`${baseUrl}/tracks`, {
      method: "POST",
      headers: cookieHeaders(freshOwner.cookie),
      body: JSON.stringify({
        title: "Home list track",
        artists: ["A"],
        projectId: freshProjectId,
      }),
    });
    expect(created.status).toBe(201);

    const afterTrack = await (
      await requestAs(freshOwner, "/me/projects")
    ).json();
    const row = afterTrack.find((p: { id: number }) => p.id === freshProjectId);
    expect(row.trackCount).toBe(1);
    expect(row.lastActivityAt).not.toBeNull();
    expect(new Date(row.lastActivityAt).getTime()).not.toBeNaN();
  });

  it("counts live and archived tracks apart on /me/projects", async () => {
    const { id: freshProjectId, owner: freshOwner } =
      await throwawayProject("HomeArchived");
    const mk = async (title: string) => {
      const res = await app.request(`${baseUrl}/tracks`, {
        method: "POST",
        headers: cookieHeaders(freshOwner.cookie),
        body: JSON.stringify({
          title,
          artists: ["A"],
          projectId: freshProjectId,
        }),
      });
      expect(res.status).toBe(201);
      return (await res.json()).id as number;
    };
    await mk("Live one");
    await mk("Live two");
    const archivedId = await mk("Shelved");
    await db
      .update(tracks)
      .set({ archivedAt: new Date() })
      .where(eq(tracks.id, archivedId));

    const rows = await (await requestAs(freshOwner, "/me/projects")).json();
    expect(
      rows.find((p: { id: number }) => p.id === freshProjectId)
    ).toMatchObject({ trackCount: 2, archivedTrackCount: 1 });
  });

  it("returns archived tracks and their sessions, flagged, from the summary reads", async () => {
    requireProject();
    const liveOld = await mkTrack("Arch live old");
    const shelved = await mkTrack("Arch shelved");
    const liveNew = await mkTrack("Arch live new");
    // The archived track is the most recently updated, so only the
    // live-first ordering can put it last.
    await db
      .update(tracks)
      .set({ updatedAt: new Date(Date.now() - 60_000) })
      .where(eq(tracks.id, liveOld));
    await db
      .update(tracks)
      .set({ archivedAt: new Date(), updatedAt: new Date(Date.now() + 60_000) })
      .where(eq(tracks.id, shelved));
    const shelvedSession = await mkSession({
      name: "Arch shelved session",
      trackId: shelved,
    });
    const liveSession = await mkSession({
      name: "Arch live session",
      trackId: liveNew,
    });
    const loose = await mkSession({ name: "Arch loose session" });

    const trackRows = (await (
      await request("owner", `/projects/${suite.projectId}/tracks/summary`)
    ).json()) as { id: number; archivedAt: string | null }[];
    const ours = trackRows.filter((t) =>
      [liveOld, shelved, liveNew].includes(t.id)
    );
    expect(ours.map((t) => t.id)).toEqual([liveNew, liveOld, shelved]);
    expect(ours.map((t) => t.archivedAt !== null)).toEqual([
      false,
      false,
      true,
    ]);
    const lastLive = trackRows.findLastIndex((t) => t.archivedAt === null);
    const firstArchived = trackRows.findIndex((t) => t.archivedAt !== null);
    expect(firstArchived).toBeGreaterThan(lastLive);

    const summaries = (await (
      await request("owner", `/projects/${suite.projectId}/sessions/summary`)
    ).json()) as {
      id: number;
      archived: boolean;
      trackTitle: string | null;
    }[];
    const flag = (id: number) => summaries.find((s) => s.id === id)?.archived;
    expect(flag(shelvedSession.id)).toBe(true);
    expect(flag(liveSession.id)).toBe(false);
    expect(flag(loose.id)).toBe(false);
    // Each names the track it is on, for a picker that would take it from there.
    const trackOf = (id: number) =>
      summaries.find((s) => s.id === id)?.trackTitle;
    expect(trackOf(liveSession.id)).toBe("Arch live new");
    expect(trackOf(loose.id)).toBeNull();

    const detail = async (id: number) =>
      (await (await request("owner", `/sessions/${id}`)).json()) as {
        archived: boolean;
      };
    expect((await detail(shelvedSession.id)).archived).toBe(true);
    expect((await detail(liveSession.id)).archived).toBe(false);
    expect((await detail(loose.id)).archived).toBe(false);

    const scanned = (await (
      await request("owner", `/projects/${suite.projectId}/sessions`)
    ).json()) as { id: number }[];
    expect(scanned.map((s) => s.id)).toContain(shelvedSession.id);
  });

  it("paginates, clamps, orders deterministically, and marks GET /projects/:id/sessions deprecated", async () => {
    requireProject();
    const other = await throwawayProject("PaginatedSessions");
    const priorities = await levelIds(other.id, other.owner);
    const priorityId = Object.values(priorities)[0]!;

    // Seed more than MAX_PAGE_SIZE (200) sessions so default bounding (50) and
    // max clamping (200) are both exercised directly against returned row counts.
    // Give rows 0..4 identical updatedAt timestamps to pin the id ASC tiebreaker.
    const totalSeeded = MAX_PAGE_SIZE + 5;
    const baseMs = Date.UTC(2026, 0, 1, 0, 0, 0);
    const tiedMs = baseMs + totalSeeded * 1000;
    const inserted = await db
      .insert(sessions)
      .values(
        Array.from({ length: totalSeeded }, (_, i) => {
          const ts = new Date(i < 5 ? tiedMs : baseMs + i * 1000);
          return {
            name: `Session ${String(i).padStart(3, "0")}`,
            daw: "ableton",
            projectId: other.id,
            priorityId,
            createdAt: ts,
            updatedAt: ts,
          };
        })
      )
      .returning({ id: sessions.id, updatedAt: sessions.updatedAt });

    const expectedIds = [...inserted]
      .sort((a, b) => {
        const diff = b.updatedAt.getTime() - a.updatedAt.getTime();
        return diff !== 0 ? diff : a.id - b.id;
      })
      .map((s) => s.id);

    // Default unparameterized request is bounded to DEFAULT_PAGE_SIZE (50),
    // ordered by updatedAt DESC, id ASC, and carries deprecation headers.
    const defaultRes = await requestAs(
      other.owner,
      `/projects/${other.id}/sessions`
    );
    expect(defaultRes.status).toBe(200);
    expect(defaultRes.headers.get("deprecation")).toBe("true");
    expect(defaultRes.headers.get("link")).toBe(
      `</api/projects/${other.id}/sessions/paginated>; rel="successor-version"`
    );
    const page1Default = (await defaultRes.json()) as { id: number }[];
    expect(page1Default).toHaveLength(DEFAULT_PAGE_SIZE);
    expect(page1Default.map((s) => s.id)).toEqual(
      expectedIds.slice(0, DEFAULT_PAGE_SIZE)
    );

    // Page 2 with default pageSize is disjoint from page 1 and follows the same order.
    const page2DefaultRes = await requestAs(
      other.owner,
      `/projects/${other.id}/sessions?page=2`
    );
    expect(page2DefaultRes.status).toBe(200);
    const page2Default = (await page2DefaultRes.json()) as { id: number }[];
    expect(page2Default).toHaveLength(DEFAULT_PAGE_SIZE);
    expect(page2Default.map((s) => s.id)).toEqual(
      expectedIds.slice(DEFAULT_PAGE_SIZE, DEFAULT_PAGE_SIZE * 2)
    );
    const page1Ids = new Set(page1Default.map((s) => s.id));
    expect(page2Default.every((s) => !page1Ids.has(s.id))).toBe(true);

    // Explicit pageSize is honored and consecutive pages are disjoint.
    const customPage1 = (await (
      await requestAs(
        other.owner,
        `/projects/${other.id}/sessions?page=1&pageSize=20`
      )
    ).json()) as { id: number }[];
    const customPage2 = (await (
      await requestAs(
        other.owner,
        `/projects/${other.id}/sessions?page=2&pageSize=20`
      )
    ).json()) as { id: number }[];
    expect(customPage1.map((s) => s.id)).toEqual(expectedIds.slice(0, 20));
    expect(customPage2.map((s) => s.id)).toEqual(expectedIds.slice(20, 40));

    // Oversized pageSize is clamped to MAX_PAGE_SIZE (200), not rejected.
    const clampedPage1Res = await requestAs(
      other.owner,
      `/projects/${other.id}/sessions?page=1&pageSize=${MAX_PAGE_SIZE + 500}`
    );
    expect(clampedPage1Res.status).toBe(200);
    const clampedPage1 = (await clampedPage1Res.json()) as { id: number }[];
    expect(clampedPage1).toHaveLength(MAX_PAGE_SIZE);
    expect(clampedPage1.map((s) => s.id)).toEqual(
      expectedIds.slice(0, MAX_PAGE_SIZE)
    );

    const clampedPage2 = (await (
      await requestAs(
        other.owner,
        `/projects/${other.id}/sessions?page=2&pageSize=${MAX_PAGE_SIZE + 500}`
      )
    ).json()) as { id: number }[];
    expect(clampedPage2).toHaveLength(totalSeeded - MAX_PAGE_SIZE);
    expect(clampedPage2.map((s) => s.id)).toEqual(
      expectedIds.slice(MAX_PAGE_SIZE)
    );

    // Invalid pagination query params are rejected with HTTP 400.
    for (const query of [
      "page=0",
      "page=-1",
      "page=abc",
      "pageSize=0",
      "pageSize=-5",
      "pageSize=1.5",
    ]) {
      const invalidRes = await requestAs(
        other.owner,
        `/projects/${other.id}/sessions?${query}`
      );
      expect(invalidRes.status).toBe(400);
    }

    // Viewer authorization floor is preserved on the deprecated route.
    await expectAccess("GET", `/projects/${suite.projectId}/sessions`, {
      viewer: 200,
      editor: 200,
      owner: 200,
    });
  });

  it("404s a project that does not exist", async () => {
    requireProject();
    const res = await request("owner", "/projects/99999999");
    expect(res.status).toBe(404);
  });

  it("gates member management by role and guards the last owner", async () => {
    requireProject();

    // Member list is a read: any member sees it, an outsider does not.
    await expectAccess("GET", `/projects/${suite.projectId}/members`, {
      viewer: 200,
      editor: 200,
      owner: 200,
    });

    const roster = await (
      await request("viewer", `/projects/${suite.projectId}/members`)
    ).json();
    expect(
      roster.some((m: { userId: string }) => m.userId === owner.userId)
    ).toBe(true);
    // A member's name identifies them; their email address is contact detail
    // only an admin's list carries, and their
    // settings are their own — a column added to `users` must be excluded from
    // the public projection rather than ride along here.
    const ownerRow = roster.find(
      (m: { userId: string }) => m.userId === owner.userId
    );
    expect(ownerRow).toMatchObject({ user: { name: expect.any(String) } });
    expect(ownerRow.user).not.toHaveProperty("email");
    expect(ownerRow.user).not.toHaveProperty("prefs");

    // Changing a role needs admin — an editor cannot.
    await expectAccess(
      "PATCH",
      `/projects/${suite.projectId}/members/${viewer.userId}`,
      { editor: 403 },
      { role: "editor" }
    );

    // Promote the editor to admin, then let them manage members.
    const promote = await request(
      "owner",
      `/projects/${suite.projectId}/members/${editor.userId}`,
      { method: "PATCH", body: JSON.stringify({ role: "admin" }) }
    );
    expect(promote.status).toBe(200);

    const asAdmin = await request(
      "editor",
      `/projects/${suite.projectId}/members/${viewer.userId}`,
      { method: "PATCH", body: JSON.stringify({ role: "editor" }) }
    );
    expect(asAdmin.status).toBe(200);

    // The sole owner cannot be demoted or removed.
    const demote = await request(
      "owner",
      `/projects/${suite.projectId}/members/${owner.userId}`,
      { method: "PATCH", body: JSON.stringify({ role: "admin" }) }
    );
    expect(demote.status).toBe(409);

    const selfRemove = await request(
      "owner",
      `/projects/${suite.projectId}/members/${owner.userId}`,
      { method: "DELETE" }
    );
    expect(selfRemove.status).toBe(409);

    // Removing a non-owner member works.
    const removed = await request(
      "owner",
      `/projects/${suite.projectId}/members/${viewer.userId}`,
      { method: "DELETE" }
    );
    expect(removed.status).toBe(204);
    const afterRemoval = await (
      await request("owner", `/projects/${suite.projectId}/members`)
    ).json();
    expect(
      afterRemoval.some((m: { userId: string }) => m.userId === viewer.userId)
    ).toBe(false);

    // Restore the suite's shared roles for the tests that follow.
    await seedMember(viewer, "viewer");
    await request(
      "owner",
      `/projects/${suite.projectId}/members/${editor.userId}`,
      {
        method: "PATCH",
        body: JSON.stringify({ role: "editor" }),
      }
    );
  });

  it("deletes a project, taking its uploads and its contents with it", async () => {
    requireProject();

    // A throwaway project, since deleting the shared one would end the run.
    const created = await request("owner", "/projects", {
      method: "POST",
      body: JSON.stringify({ name: `Doomed Project ${Date.now()}`, links: [] }),
    });
    expect(created.status).toBe(201);
    const doomedId = (await created.json()).id as number;

    const upload = async (route: "assets" | "images") => {
      const form = new FormData();
      form.append(
        "file",
        new File([await testImage()], `doomed-${route}.jpeg`, {
          type: "image/jpeg",
        })
      );
      form.append("projectId", String(doomedId));
      const res = await app.request(`${baseUrl}/${route}/upload`, {
        method: "POST",
        headers: { Cookie: owner.cookie, Origin: trustedOrigin },
        body: form,
      });
      expect(res.status).toBe(201);
      return (await res.json()).id as number;
    };

    const assetId = await upload("assets");
    const imageId = await upload("images");

    const trackRes = await request("owner", "/tracks", {
      method: "POST",
      body: JSON.stringify({
        title: "Doomed Track",
        artists: ["A"],
        projectId: doomedId,
      }),
    });
    expect(trackRes.status).toBe(201);
    const trackId = (await trackRes.json()).id as number;

    const collectionRes = await request("owner", "/collections", {
      method: "POST",
      body: JSON.stringify({ title: "Doomed Collection", projectId: doomedId }),
    });
    expect(collectionRes.status).toBe(201);
    const collectionId = (await collectionRes.json()).id as number;

    const sessionRes = await request("owner", "/sessions", {
      method: "POST",
      body: JSON.stringify({
        name: "Doomed Session",
        daw: "ableton",
        projectId: doomedId,
      }),
    });
    expect(sessionRes.status).toBe(201);
    const sessionId = (await sessionRes.json()).id as number;

    const audioForm = new FormData();
    audioForm.append(
      "file",
      new File([fakeWav], "doomed-audio.wav", { type: "audio/wav" })
    );
    audioForm.append("projectId", String(doomedId));
    const audioUpload = await app.request(`${baseUrl}/assets/upload`, {
      method: "POST",
      headers: { Cookie: owner.cookie, Origin: trustedOrigin },
      body: audioForm,
    });
    expect(audioUpload.status).toBe(201);
    const audioAsset = (await audioUpload.json()) as {
      id: number;
      assetPath: string;
    };
    await makeAudible(audioAsset.assetPath);

    const linkRes = await request("owner", `/tracks/${trackId}/audios`, {
      method: "POST",
      body: JSON.stringify({ assetIds: [audioAsset.id] }),
    });
    expect(linkRes.status).toBe(201);
    await settleJobs((await linkRes.json()).analysisJobIds);

    const [audioRow] = await db
      .select({ spectrogramKey: trackAudios.spectrogramKey })
      .from(trackAudios)
      .where(eq(trackAudios.assetId, audioAsset.id));
    expect(audioRow?.spectrogramKey).toBeTruthy();
    expect(existsSync(onDiskPath(audioRow!.spectrogramKey!))).toBe(true);

    const deleted = await request("owner", `/projects/${doomedId}`, {
      method: "DELETE",
    });
    expect(deleted.status).toBe(204);
    expect(await deleted.text()).toBe("");

    // The track's own version cascades away with the project, so the
    // spectrogram PNG it named has to be cleaned up too rather than left
    // behind under `static/analysis/`.
    expect(existsSync(onDiskPath(audioRow!.spectrogramKey!))).toBe(false);

    // Nothing outlives the project. Contents used to be left project-less,
    // which put them outside every membership check.
    expect(
      await db.select().from(assets).where(eq(assets.id, assetId))
    ).toHaveLength(0);
    expect(
      await db.select().from(images).where(eq(images.id, imageId))
    ).toHaveLength(0);

    expect((await request("owner", `/tracks/${trackId}`)).status).toBe(404);
    expect(
      (await request("owner", `/collections/${collectionId}`)).status
    ).toBe(404);
    expect((await request("owner", `/sessions/${sessionId}`)).status).toBe(404);

    expect(
      await db.select().from(tracks).where(eq(tracks.id, trackId))
    ).toHaveLength(0);
    expect(
      await db
        .select()
        .from(collections)
        .where(eq(collections.id, collectionId))
    ).toHaveLength(0);
    expect(
      await db.select().from(sessions).where(eq(sessions.id, sessionId))
    ).toHaveLength(0);
  });

  it("removes a deleted project's stored keys and image variants concurrently", async () => {
    requireProject();

    const created = await request("owner", "/projects", {
      method: "POST",
      body: JSON.stringify({
        name: `Parallel Delete ${Date.now()}`,
        links: [],
      }),
    });
    expect(created.status).toBe(201);
    const doomedId = (await created.json()).id as number;

    const upload = async (route: "assets" | "images", name: string) => {
      const form = new FormData();
      form.append(
        "file",
        new File([await testImage()], name, { type: "image/jpeg" })
      );
      form.append("projectId", String(doomedId));
      const res = await app.request(`${baseUrl}/${route}/upload`, {
        method: "POST",
        headers: { Cookie: owner.cookie, Origin: trustedOrigin },
        body: form,
      });
      expect(res.status).toBe(201);
      return (await res.json()) as { id: number; assetPath: string };
    };

    const asset = await upload("assets", "parallel-asset.jpeg");
    const image = await upload("images", "parallel-image.jpeg");

    const baseBackend = storageBackend();
    let inFlight = 0;
    let peakInFlight = 0;
    const removedKeys: string[] = [];

    const spyBackend: StorageBackend = {
      kind: baseBackend.kind,
      exists: (k) => baseBackend.exists(k),
      stat: (k) => baseBackend.stat(k),
      readBytes: (k) => baseBackend.readBytes(k),
      readStream: (k, r) => baseBackend.readStream(k, r),
      putBytes: (k, b, c) => baseBackend.putBytes(k, b, c),
      putFromFile: (k, p, c) => baseBackend.putFromFile(k, p, c),
      putObjects: (f) => baseBackend.putObjects(f),
      remove: async (key) => {
        removedKeys.push(key);
        inFlight++;
        peakInFlight = Math.max(peakInFlight, inFlight);
        try {
          await new Promise((resolve) => setTimeout(resolve, 15));
          return await baseBackend.remove(key);
        } finally {
          inFlight--;
        }
      },
      listEntries: () => baseBackend.listEntries(),
      withLocalFile: (k, fn) => baseBackend.withLocalFile(k, fn),
    };

    setStorageBackend(spyBackend);
    try {
      const deleted = await request("owner", `/projects/${doomedId}`, {
        method: "DELETE",
      });
      expect(deleted.status).toBe(204);
    } finally {
      setStorageBackend(null);
    }

    const expectedKeys = [
      asset.assetPath,
      ...variantKeys(asset.assetPath),
      image.assetPath,
      ...variantKeys(image.assetPath),
    ];
    expect(new Set(removedKeys)).toEqual(new Set(expectedKeys));
    expect(peakInFlight).toBeGreaterThan(1);
  });
});

describe("track artists", () => {
  it("lists every artist credited on the project's tracks, most credited first", async () => {
    requireProject();
    // Its own project, so the shared project's tracks stay out of the list.
    const other = await suite.throwawayProject("Artists");
    const credit = async (title: string, artists: string[]) => {
      const res = await requestAs(other.owner, "/tracks", {
        method: "POST",
        body: JSON.stringify({ title, artists, projectId: other.id }),
      });
      expect(res.status).toBe(201);
      return (await res.json()).id as number;
    };
    await credit("Credited twice", ["Marlow Reed", "Ada Vale"]);
    await credit("Credited once", ["Ada Vale"]);
    await credit("Uncredited", []);
    const shelved = await credit("Shelved", ["Iris Hale"]);
    await db
      .update(tracks)
      .set({ archivedAt: new Date() })
      .where(eq(tracks.id, shelved));

    const res = await requestAs(
      other.editor,
      `/projects/${other.id}/tracks/artists`
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(["Ada Vale", "Iris Hale", "Marlow Reed"]);
  });
});

describe("membership ranks", () => {
  /**
   * A throwaway project whose roster is written straight to the table, so a
   * test can start from a shape the API will not produce — a second owner, or
   * an admin who did not climb there through a route. Removed by id at the
   * end, since the actor holding the owner role may have changed by then.
   */
  async function withRoster<T>(
    roster: Record<string, "owner" | "admin" | "editor" | "viewer">,
    run: (rosterProjectId: number) => Promise<T>
  ): Promise<T> {
    const created = await request("owner", "/projects", {
      method: "POST",
      body: JSON.stringify({
        name: `Roster Project ${Date.now()}`,
        links: [],
      }),
    });
    expect(created.status).toBe(201);
    const rosterProjectId = (await created.json()).id as number;

    for (const [userId, role] of Object.entries(roster)) {
      await db
        .insert(members)
        .values({ projectId: rosterProjectId, userId, role })
        .onConflictDoUpdate({
          target: [members.userId, members.projectId],
          set: { role },
        });
    }
    invalidateMembershipCache(undefined, rosterProjectId);

    try {
      return await run(rosterProjectId);
    } finally {
      await db.delete(projects).where(eq(projects.id, rosterProjectId));
      invalidateMembershipCache(undefined, rosterProjectId);
    }
  }

  const ownersOf = (rosterProjectId: number) =>
    db
      .select({ userId: members.userId })
      .from(members)
      .where(
        and(eq(members.projectId, rosterProjectId), eq(members.role, "owner"))
      );

  it("refuses owner as a role the member route can assign", async () => {
    requireProject();
    const admin = await signUpAndSignIn("Rank Self Promoter");

    await withRoster({ [admin.userId]: "admin" }, async (id) => {
      const res = await requestAs(
        admin,
        `/projects/${id}/members/${admin.userId}`,
        { method: "PATCH", body: JSON.stringify({ role: "owner" }) }
      );
      expect(res.status).toBe(400);

      const [stillAdmin] = await db
        .select({ role: members.role })
        .from(members)
        .where(
          and(eq(members.projectId, id), eq(members.userId, admin.userId))
        );
      expect(stillAdmin?.role).toBe("admin");
    });
  });

  it("refuses to change or remove a member who outranks the actor", async () => {
    requireProject();
    const admin = await signUpAndSignIn("Rank Owner Demoter");

    await withRoster({ [admin.userId]: "admin" }, async (id) => {
      const demoted = await requestAs(
        admin,
        `/projects/${id}/members/${owner.userId}`,
        { method: "PATCH", body: JSON.stringify({ role: "editor" }) }
      );
      expect(demoted.status).toBe(403);

      const removed = await requestAs(
        admin,
        `/projects/${id}/members/${owner.userId}`,
        { method: "DELETE" }
      );
      expect(removed.status).toBe(403);

      expect(await ownersOf(id)).toHaveLength(1);
    });
  });

  it("lets an admin remove a peer admin but not an editor remove one", async () => {
    requireProject();
    const first = await signUpAndSignIn("Rank Admin One");
    const second = await signUpAndSignIn("Rank Admin Two");
    const junior = await signUpAndSignIn("Rank Editor");

    await withRoster(
      {
        [first.userId]: "admin",
        [second.userId]: "admin",
        [junior.userId]: "editor",
      },
      async (id) => {
        const byEditor = await requestAs(
          junior,
          `/projects/${id}/members/${first.userId}`,
          { method: "DELETE" }
        );
        expect(byEditor.status).toBe(403);

        const byPeer = await requestAs(
          first,
          `/projects/${id}/members/${second.userId}`,
          { method: "DELETE" }
        );
        expect(byPeer.status).toBe(204);
      }
    );
  });

  it("refuses an invite at a role above the inviter", async () => {
    requireProject();
    const junior = await signUpAndSignIn("Rank Inviter");
    const guest = await signUpAndSignIn("Rank Invitee");

    await withRoster({ [junior.userId]: "editor" }, async (id) => {
      const res = await requestAs(junior, `/projects/${id}/invites`, {
        method: "POST",
        body: JSON.stringify({ email: guest.email, role: "admin" }),
      });
      expect(res.status).toBe(403);
    });
  });

  it("lets a member remove themselves unless they are the last owner", async () => {
    requireProject();
    const leaver = await signUpAndSignIn("Rank Leaver");

    await withRoster({ [leaver.userId]: "admin" }, async (id) => {
      const left = await requestAs(
        leaver,
        `/projects/${id}/members/${leaver.userId}`,
        { method: "DELETE" }
      );
      expect(left.status).toBe(204);

      const lastOwner = await requestAs(
        owner,
        `/projects/${id}/members/${owner.userId}`,
        { method: "DELETE" }
      );
      expect(lastOwner.status).toBe(409);
    });
  });

  it("lets an editor and a viewer leave a project of their own accord", async () => {
    requireProject();
    const quittingEditor = await signUpAndSignIn("Leave Editor");
    const quittingViewer = await signUpAndSignIn("Leave Viewer");

    await withRoster(
      {
        [quittingEditor.userId]: "editor",
        [quittingViewer.userId]: "viewer",
      },
      async (id) => {
        for (const actor of [quittingEditor, quittingViewer]) {
          const left = await requestAs(actor, `/projects/${id}/leave`, {
            method: "POST",
          });
          expect(left.status).toBe(200);

          expect(
            await db
              .select()
              .from(members)
              .where(
                and(eq(members.projectId, id), eq(members.userId, actor.userId))
              )
          ).toHaveLength(0);

          const afterwards = await requestAs(actor, `/projects/${id}`);
          expect(afterwards.status).toBe(404);
        }
      }
    );
  });

  it("refuses to let the last owner leave", async () => {
    requireProject();

    await withRoster({}, async (id) => {
      const res = await requestAs(owner, `/projects/${id}/leave`, {
        method: "POST",
      });
      expect(res.status).toBe(409);
      expect(await ownersOf(id)).toHaveLength(1);
    });
  });

  it("keeps one owner when two of them step down at the same moment", async () => {
    requireProject();
    const coOwner = await signUpAndSignIn("Rank Co-owner");

    await withRoster({ [coOwner.userId]: "owner" }, async (id) => {
      const stepDown = (actor: Actor) =>
        requestAs(actor, `/projects/${id}/members/${actor.userId}`, {
          method: "PATCH",
          body: JSON.stringify({ role: "admin" }),
        });

      const results = await Promise.all([stepDown(owner), stepDown(coOwner)]);
      expect(results.map((res) => res.status).sort()).toEqual([200, 409]);

      expect(await ownersOf(id)).toHaveLength(1);
    });
  });
});

describe("ownership transfer", () => {
  /**
   * A throwaway project owned by `owner`, torn down at the end of the test so
   * ownership transfers do not bleed into the suite's shared project.
   */
  async function withOwnedProject<T>(
    run: (rosterProjectId: number) => Promise<T>
  ): Promise<T> {
    const created = await request("owner", "/projects", {
      method: "POST",
      body: JSON.stringify({
        name: `Transfer Project ${Date.now()}`,
        links: [],
      }),
    });
    expect(created.status).toBe(201);
    const rosterProjectId = (await created.json()).id as number;

    try {
      return await run(rosterProjectId);
    } finally {
      await db.delete(projects).where(eq(projects.id, rosterProjectId));
    }
  }

  /** Adds `actor` to `rosterProjectId` the way a real user joins: invite then accept. */
  async function addMember(
    rosterProjectId: number,
    actor: Actor,
    role: "admin" | "editor" | "viewer"
  ) {
    const invited = await request(
      "owner",
      `/projects/${rosterProjectId}/invites`,
      {
        method: "POST",
        body: JSON.stringify({ email: actor.email, role }),
      }
    );
    expect(invited.status).toBe(201);
    const { token } = await invited.json();

    const accepted = await requestAs(actor, `/invites/${token}/accept`, {
      method: "POST",
    });
    expect(accepted.status).toBe(200);
  }

  it("moves ownership to a member and demotes the caller to admin", async () => {
    requireProject();
    const target = await signUpAndSignIn("Transfer Editor");

    await withOwnedProject(async (id) => {
      await addMember(id, target, "editor");

      const res = await requestAs(owner, `/projects/${id}/transfer-ownership`, {
        method: "POST",
        body: JSON.stringify({ userId: target.userId }),
      });
      expect(res.status).toBe(200);

      const [newOwner] = await db
        .select({ role: members.role })
        .from(members)
        .where(
          and(eq(members.projectId, id), eq(members.userId, target.userId))
        );
      expect(newOwner?.role).toBe("owner");

      const [previousOwner] = await db
        .select({ role: members.role })
        .from(members)
        .where(
          and(eq(members.projectId, id), eq(members.userId, owner.userId))
        );
      expect(previousOwner?.role).toBe("admin");

      const deleted = await requestAs(owner, `/projects/${id}`, {
        method: "DELETE",
      });
      expect(deleted.status).toBe(403);
    });
  });

  it("refuses a caller who is not the owner", async () => {
    requireProject();
    const admin = await signUpAndSignIn("Transfer Admin");
    const target = await signUpAndSignIn("Transfer Target");

    await withOwnedProject(async (id) => {
      await addMember(id, admin, "admin");
      await addMember(id, target, "editor");

      const res = await requestAs(admin, `/projects/${id}/transfer-ownership`, {
        method: "POST",
        body: JSON.stringify({ userId: target.userId }),
      });
      expect(res.status).toBe(403);
    });
  });

  it("refuses to transfer to a user who is not a member", async () => {
    requireProject();
    const outsider = await signUpAndSignIn("Transfer Outsider");

    await withOwnedProject(async (id) => {
      const res = await requestAs(owner, `/projects/${id}/transfer-ownership`, {
        method: "POST",
        body: JSON.stringify({ userId: outsider.userId }),
      });
      expect(res.status).toBe(404);
    });
  });

  it("refuses to transfer ownership to yourself", async () => {
    requireProject();

    await withOwnedProject(async (id) => {
      const res = await requestAs(owner, `/projects/${id}/transfer-ownership`, {
        method: "POST",
        body: JSON.stringify({ userId: owner.userId }),
      });
      expect(res.status).toBe(400);
    });
  });
});

describe("invites", () => {
  it("invites, lists, accepts, and revokes", async () => {
    requireProject();

    const newcomer = await signUpAndSignIn("Suite Newcomer");

    // Creating and listing invites is admin-only.
    await expectAccess(
      "POST",
      `/projects/${suite.projectId}/invites`,
      { viewer: 403, editor: 403 },
      { email: newcomer.email, role: "editor" }
    );
    await expectAccess("GET", `/projects/${suite.projectId}/invites`, {
      viewer: 403,
      editor: 403,
      owner: 200,
    });

    const created = await request(
      "owner",
      `/projects/${suite.projectId}/invites`,
      {
        method: "POST",
        body: JSON.stringify({ email: newcomer.email, role: "editor" }),
      }
    );
    expect(created.status).toBe(201);
    const invite = await created.json();
    expect(invite.token).toBeTypeOf("string");

    const pending = await (
      await request("owner", `/projects/${suite.projectId}/invites`)
    ).json();
    expect(pending.some((i: { id: number }) => i.id === invite.id)).toBe(true);

    const accept = await app.request(
      `${baseUrl}/invites/${invite.token}/accept`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: newcomer.cookie,
        },
      }
    );
    expect(accept.status).toBe(200);

    // The newcomer is now an editor and can hit editor-gated routes.
    const asMember = await app.request(
      `${baseUrl}/projects/${suite.projectId}`,
      {
        headers: { Cookie: newcomer.cookie },
      }
    );
    expect(asMember.status).toBe(200);

    // Accepting it again fails, and it no longer shows as pending.
    const reaccept = await app.request(
      `${baseUrl}/invites/${invite.token}/accept`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: newcomer.cookie,
        },
      }
    );
    expect(reaccept.status).toBe(409);

    const stillPending = await (
      await request("owner", `/projects/${suite.projectId}/invites`)
    ).json();
    expect(stillPending.some((i: { id: number }) => i.id === invite.id)).toBe(
      false
    );

    // Clean up the newcomer's membership so the shared project's roster is
    // back to the suite's four actors.
    await request(
      "owner",
      `/projects/${suite.projectId}/members/${newcomer.userId}`,
      { method: "DELETE" }
    );
  });

  it("exposes a public preview of an invite by token", async () => {
    requireProject();
    const guest = await signUpAndSignIn("Suite Previewee");

    const created = await request(
      "owner",
      `/projects/${suite.projectId}/invites`,
      {
        method: "POST",
        body: JSON.stringify({ email: guest.email, role: "viewer" }),
      }
    );
    const invite = await created.json();

    // No credentials at all — the acceptance page reads this before sign-in.
    const preview = await app.request(`${baseUrl}/invites/${invite.token}`);
    expect(preview.status).toBe(200);
    const body = await preview.json();
    expect(body).toMatchObject({
      role: "viewer",
      projectName: expect.any(String),
      email: guest.email,
      expired: false,
      accepted: false,
    });

    const missing = await app.request(`${baseUrl}/invites/does-not-exist`);
    expect(missing.status).toBe(404);

    await request("owner", `/invites/${invite.id}`, { method: "DELETE" });
  });

  it("refuses to invite someone who is already a member", async () => {
    requireProject();
    const res = await request("owner", `/projects/${suite.projectId}/invites`, {
      method: "POST",
      body: JSON.stringify({ email: editor.email, role: "viewer" }),
    });
    expect(res.status).toBe(409);
  });

  it("revokes a pending invite (admin only)", async () => {
    requireProject();
    const target = await signUpAndSignIn("Suite Revokee");

    const created = await request(
      "owner",
      `/projects/${suite.projectId}/invites`,
      {
        method: "POST",
        body: JSON.stringify({ email: target.email, role: "viewer" }),
      }
    );
    const invite = await created.json();

    // An editor may revoke an invite they sent, so another's is not found.
    await expectAccess("DELETE", `/invites/${invite.id}`, {
      viewer: 403,
      editor: 404,
    });

    const revoked = await request("owner", `/invites/${invite.id}`, {
      method: "DELETE",
    });
    expect(revoked.status).toBe(204);

    const accept = await app.request(
      `${baseUrl}/invites/${invite.token}/accept`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: target.cookie },
      }
    );
    expect(accept.status).toBe(404);
  });

  it("redeems a token once when two requests race", async () => {
    requireProject();
    const racer = await signUpAndSignIn("Suite Racer");

    const created = await request(
      "owner",
      `/projects/${suite.projectId}/invites`,
      {
        method: "POST",
        body: JSON.stringify({ email: racer.email, role: "viewer" }),
      }
    );
    expect(created.status).toBe(201);
    const invite = await created.json();

    const accept = () =>
      requestAs(racer, `/invites/${invite.token}/accept`, { method: "POST" });
    const results = await Promise.all([accept(), accept()]);
    expect(results.map((res) => res.status).sort()).toEqual([200, 409]);

    await request(
      "owner",
      `/projects/${suite.projectId}/members/${racer.userId}`,
      {
        method: "DELETE",
      }
    );
  });

  it("refuses an expired token", async () => {
    requireProject();
    const latecomer = await signUpAndSignIn("Suite Latecomer");

    const created = await request(
      "owner",
      `/projects/${suite.projectId}/invites`,
      {
        method: "POST",
        body: JSON.stringify({ email: latecomer.email, role: "viewer" }),
      }
    );
    expect(created.status).toBe(201);
    const invite = await created.json();

    await db
      .update(invites)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(invites.id, invite.id));

    const accepted = await requestAs(
      latecomer,
      `/invites/${invite.token}/accept`,
      { method: "POST" }
    );
    expect(accepted.status).toBe(410);

    const preview = await app.request(`${baseUrl}/invites/${invite.token}`);
    expect((await preview.json()).expired).toBe(true);

    await request("owner", `/invites/${invite.id}`, { method: "DELETE" });
  });

  it("refuses an editor 403 forbidden while only admins may invite, which is the default", async () => {
    requireProject();
    const invitee = await signUpAndSignIn("Suite Editor Invitee");

    const res = await request(
      "editor",
      `/projects/${suite.projectId}/invites`,
      {
        method: "POST",
        body: JSON.stringify({ email: invitee.email, role: "viewer" }),
      }
    );

    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe("forbidden");
  });

  it("lets an editor invite where the project allows it, with its default role and lifetime", async () => {
    requireProject();
    const invitee = await signUpAndSignIn("Suite Defaulted Invitee");

    const res = await withProjectPolicyForTest(
      suite.projectId,
      {
        sharing: {
          whoMayInvite: "editor",
          inviteRole: "editor",
          inviteDays: 2,
        },
      },
      () =>
        request("editor", `/projects/${suite.projectId}/invites`, {
          method: "POST",
          body: JSON.stringify({ email: invitee.email }),
        })
    );

    expect(res.status).toBe(201);
    const invite = (await res.json()) as {
      id: number;
      role: string;
      expiresAt: string;
    };
    expect(invite.role).toBe("editor");
    const lifetime = new Date(invite.expiresAt).getTime() - Date.now();
    expect(lifetime).toBeGreaterThan(2 * 24 * 60 * 60 * 1000 - 60_000);
    expect(lifetime).toBeLessThanOrEqual(2 * 24 * 60 * 60 * 1000);

    await request("owner", `/invites/${invite.id}`, { method: "DELETE" });
  });

  it("refuses an admin 403 forbidden when only the owner may invite, and leaves existing invites alone", async () => {
    requireProject();
    const admin = await signUpAndSignIn("Suite Invite Admin");
    await seedMember(admin, "admin");
    const earlier = await signUpAndSignIn("Suite Earlier Invitee");
    const created = await request(
      "owner",
      `/projects/${suite.projectId}/invites`,
      {
        method: "POST",
        body: JSON.stringify({ email: earlier.email, role: "viewer" }),
      }
    );
    const invite = (await created.json()) as { id: number };
    const later = await signUpAndSignIn("Suite Refused Invitee");

    await withProjectPolicyForTest(
      suite.projectId,
      { sharing: { whoMayInvite: "owner" } },
      async () => {
        const refused = await requestAs(
          admin,
          `/projects/${suite.projectId}/invites`,
          {
            method: "POST",
            body: JSON.stringify({ email: later.email, role: "viewer" }),
          }
        );
        expect(refused.status).toBe(403);
        expect((await refused.json()).code).toBe("forbidden");

        const byOwner = await request(
          "owner",
          `/projects/${suite.projectId}/invites`,
          {
            method: "POST",
            body: JSON.stringify({ email: later.email, role: "viewer" }),
          }
        );
        expect(byOwner.status).toBe(201);
      }
    );

    const pending = (await (
      await request("owner", `/projects/${suite.projectId}/invites`)
    ).json()) as { id: number; email: string }[];
    expect(pending.map((i) => i.id)).toContain(invite.id);

    await request(
      "owner",
      `/projects/${suite.projectId}/members/${admin.userId}`,
      { method: "DELETE" }
    );
  });
});

describe("search", () => {
  it("finds a track for a member and gates access like every other project read", async () => {
    requireProject();

    const created = await request("owner", "/tracks", {
      method: "POST",
      body: JSON.stringify({
        title: "Search Route Marker Track",
        artists: [],
        projectId: suite.projectId,
      }),
    });
    expect(created.status).toBe(201);

    await expectAccess(
      "GET",
      `/projects/${suite.projectId}/search?q=Search Route Marker`,
      { viewer: 200, editor: 200, owner: 200 }
    );

    const found = await (
      await request(
        "viewer",
        `/projects/${suite.projectId}/search?q=Search Route Marker`
      )
    ).json();
    expect(
      found.some(
        (r: { title: string }) => r.title === "Search Route Marker Track"
      )
    ).toBe(true);
  });

  it("handles empty queries, type filters, and limit bounds", async () => {
    requireProject();
    const empty = await request(
      "viewer",
      `/projects/${suite.projectId}/search?q=`
    );
    expect(empty.status).toBe(200);
    expect(await empty.json()).toEqual([]);

    const filtered = await request(
      "viewer",
      `/projects/${suite.projectId}/search?q=Search Route Marker&types=collection`
    );
    expect(filtered.status).toBe(200);
    expect(await filtered.json()).toEqual([]);

    const capped = await request(
      "viewer",
      `/projects/${suite.projectId}/search?q=Search Route Marker&limit=${MAX_SEARCH_LIMIT + 50}`
    );
    expect(capped.status).toBe(200);
    const found = await capped.json();
    expect(found.length).toBeGreaterThan(0);
    expect(found.length).toBeLessThanOrEqual(MAX_SEARCH_LIMIT);

    const badLimit = await request(
      "viewer",
      `/projects/${suite.projectId}/search?q=Search Route Marker&limit=0`
    );
    expect(badLimit.status).toBe(400);
  });
});

describe("paginated project lists", () => {
  type GroupSummary = { key: string; label: string; count: number };
  type Page<T> = {
    rows: T[];
    rowCount: number;
    page: number;
    pageSize: number;
    groups: GroupSummary[];
  };

  const getPage = async <T>(
    entity: "tracks" | "collections" | "sessions",
    qs: string
  ): Promise<Page<T>> => {
    const res = await request(
      "owner",
      `/projects/${suite.projectId}/${entity}/paginated${qs ? `?${qs}` : ""}`
    );
    expect(res.status, `${entity} ${qs}`).toBe(200);
    return res.json();
  };

  it("returns a bounded page and a full-set rowCount", async () => {
    requireProject();

    const titles = ["pg-a", "pg-b", "pg-c", "pg-d", "pg-e"];
    for (const t of titles) await mkTrack(t);

    const first = await getPage<{ id: number; title: string }>(
      "tracks",
      "pageSize=2&sort=title.asc&q=pg-"
    );
    expect(first.rows).toHaveLength(2);
    expect(first.rows.map((r) => r.title)).toEqual(["pg-a", "pg-b"]);
    expect(first.rowCount).toBe(5);
    expect(first.page).toBe(1);
    expect(first.pageSize).toBe(2);

    const third = await getPage<{ title: string }>(
      "tracks",
      "page=3&pageSize=2&sort=title.asc&q=pg-"
    );
    expect(third.rows.map((r) => r.title)).toEqual(["pg-e"]);
    expect(third.rowCount).toBe(5);

    const pastEnd = await getPage<unknown>(
      "tracks",
      "page=999&pageSize=25&q=pg-"
    );
    expect(pastEnd.rows).toHaveLength(0);
    expect(pastEnd.rowCount).toBe(5);
  });

  /*
   * Listing rows are deliberately narrower than detail responses so pages
   * never ship notes documents, comment threads, or attachments per row.
   */
  it("returns slim list-shaped rows for tracks, collections and sessions", async () => {
    requireProject();

    const trackId = await mkTrack("shape-track");
    const collectionId = await mkCollection("shape-collection");
    await request("owner", `/collections/${collectionId}/tracks`, {
      method: "POST",
      body: JSON.stringify({ trackId }),
    });
    const session = await mkSession({
      name: "shape-session",
      trackId,
      main: true,
    });
    const asset = await uploadAsset("shape-track-audio.wav");
    await request("owner", `/tracks/${trackId}/audios`, {
      method: "POST",
      body: JSON.stringify({ assetIds: [asset.id] }),
    });

    const trackRow = (
      await getPage<Record<string, unknown>>("tracks", "q=shape-track")
    ).rows.find((r) => r.id === trackId)!;
    for (const key of [
      "title",
      "artists",
      "priority",
      "status",
      "collections",
      "sessions",
      "relations",
      "labels",
      "key",
      "bpm",
    ]) {
      expect(trackRow, key).toHaveProperty(key);
    }
    for (const key of [
      "notes",
      "notesText",
      "attachments",
      "audios",
      "primaryAudio",
    ]) {
      expect(trackRow, key).not.toHaveProperty(key);
    }
    expect(
      Object.keys(
        (trackRow.collections as Record<string, unknown>[])[0]!
      ).sort()
    ).toEqual(["id", "image", "title"]);
    const detail = await (await request("owner", `/tracks/${trackId}`)).json();
    expect(detail).toHaveProperty("audios");
    expect(detail).toHaveProperty("notes");

    const collRow = (
      await getPage<Record<string, unknown>>(
        "collections",
        "q=shape-collection"
      )
    ).rows.find((r) => r.id === collectionId)!;
    for (const key of [
      "title",
      "status",
      "tracks",
      "labels",
      "releaseDate",
      "upc",
    ]) {
      expect(collRow, key).toHaveProperty(key);
    }
    for (const key of ["notes", "notesText", "comments", "attachments"]) {
      expect(collRow, key).not.toHaveProperty(key);
    }
    expect(
      Object.keys((collRow.tracks as Record<string, unknown>[])[0]!).sort()
    ).toEqual([
      "hasPlayableAudio",
      "id",
      "image",
      "priority",
      "status",
      "title",
    ]);

    const sessRow = (
      await getPage<Record<string, unknown>>("sessions", "q=shape-session")
    ).rows.find((r) => r.id === session.id)!;
    for (const key of [
      "name",
      "daw",
      "track",
      "labels",
      "tempo",
      "localFilepath",
    ]) {
      expect(sessRow, key).toHaveProperty(key);
    }
    for (const key of [
      "notes",
      "notesText",
      "samplePaths",
      "comments",
      "attachments",
    ]) {
      expect(sessRow, key).not.toHaveProperty(key);
    }
    expect(
      Object.keys(sessRow.track as Record<string, unknown>).sort()
    ).toEqual(["collections", "id", "title"]);
  });

  it("orders by id as a tiebreaker so a page boundary is stable", async () => {
    requireProject();

    // Same sort value (equal titles) across the boundary: without the id
    // tiebreaker the two middle rows could swap between the pages.
    const tie = ["tie", "tie", "tie", "tie"];
    const ids: number[] = [];
    for (const t of tie) ids.push(await mkTrack(t));
    ids.sort((a, b) => a - b);

    const p1 = await getPage<{ id: number }>(
      "tracks",
      "pageSize=2&sort=title.asc&q=tie"
    );
    const p2 = await getPage<{ id: number }>(
      "tracks",
      "page=2&pageSize=2&sort=title.asc&q=tie"
    );
    expect([...p1.rows, ...p2.rows].map((r) => r.id)).toEqual(ids);
  });

  it("patches a track's priority level and sorts by the scale's rank both ways", async () => {
    requireProject();
    const levels = await levelIds();

    const low = await mkTrack("prio-low");
    const urgent = await mkTrack("prio-urgent");
    const medium = await mkTrack("prio-medium");

    for (const [id, name] of [
      [low, "Low"],
      [urgent, "Urgent"],
      [medium, "Medium"],
    ] as const) {
      const res = await request("owner", `/tracks/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ priorityId: levels[name] }),
      });
      expect(res.status).toBe(200);
      expect((await res.json()).priorityId).toBe(levels[name]!);
    }

    const names = async (direction: "asc" | "desc") =>
      (
        await getPage<{ priority: { name: string } }>(
          "tracks",
          `sort=priority.${direction}&q=prio-`
        )
      ).rows.map((r) => r.priority.name);
    expect(await names("desc")).toEqual(["Urgent", "Medium", "Low"]);
    expect(await names("asc")).toEqual(["Low", "Medium", "Urgent"]);
  });

  it("refuses a priority level the project does not have with a 400", async () => {
    requireProject();
    const id = await mkTrack("prio-bad");
    const elsewhere = await throwawayProject("PrioElsewhere");
    const foreign = await levelIds(elsewhere.id, elsewhere.owner);

    for (const priorityId of [foreign.High!, 2_000_000_000]) {
      const res = await request("owner", `/tracks/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ priorityId }),
      });
      expect(res.status).toBe(400);
    }
    const detail = await (await request("owner", `/tracks/${id}`)).json();
    expect(detail.priority.name).toBe("None");
  });

  it("ignores a sort key that is not whitelisted", async () => {
    requireProject();

    // `notes` is a real column but not a permitted sort key — the request must
    // still succeed (falling back to the default order) rather than error or
    // interpolate the string into ORDER BY.
    const res = await request(
      "owner",
      `/projects/${suite.projectId}/tracks/paginated?sort=notes.asc`
    );
    expect(res.status).toBe(200);
    const evil = await request(
      "owner",
      `/projects/${suite.projectId}/tracks/paginated?sort=${encodeURIComponent(
        "title; drop table tracks"
      )}.asc`
    );
    expect(evil.status).toBe(200);
  });

  it("filters tracks by status and collection membership", async () => {
    requireProject();

    const status = await mkStatus("Paginated");
    const trackId = await mkTrack("filter-target");
    await request("owner", `/tracks/${trackId}`, {
      method: "PATCH",
      body: JSON.stringify({ statusId: status.id }),
    });
    const collectionId = await mkCollection("filter-collection");
    await request("owner", `/collections/${collectionId}/tracks`, {
      method: "POST",
      body: JSON.stringify({ trackId }),
    });

    const byStatus = await getPage<{ id: number }>(
      "tracks",
      `status=${status.id}`
    );
    expect(byStatus.rows.map((r) => r.id)).toContain(trackId);
    expect(byStatus.rows.every((r) => r.id === trackId)).toBe(true);

    const byCollection = await getPage<{ id: number }>(
      "tracks",
      `collection=${collectionId}`
    );
    expect(byCollection.rows.map((r) => r.id)).toEqual([trackId]);
  });

  it("sorts plain and grouped lists by joined columns (status, bpm, session track)", async () => {
    requireProject();

    const low = await mkStatus("JoinLow", 10);
    const high = await mkStatus("JoinHigh", 90);
    const highT = await mkTrack("join-sort-high");
    const lowT = await mkTrack("join-sort-low");
    for (const [t, s] of [
      [lowT, low.id],
      [highT, high.id],
    ] as const) {
      await request("owner", `/tracks/${t}`, {
        method: "PATCH",
        body: JSON.stringify({ statusId: s }),
      });
    }
    await mkSession({
      name: "gts-zed",
      trackId: highT,
      main: true,
      tempo: "180",
    });
    await mkSession({
      name: "gts-abe",
      trackId: lowT,
      main: true,
      tempo: "70",
    });

    const plainStatus = await getPage<{ id: number }>(
      "tracks",
      "sort=status.asc&q=join-sort-"
    );
    expect(plainStatus.rows.map((r) => r.id)).toEqual([lowT, highT]);

    const groupedStatus = await getPage<{ id: number }>(
      "tracks",
      "sort=status.asc&groupBy=priority&q=join-sort-"
    );
    expect(groupedStatus.rows.map((r) => r.id)).toEqual([lowT, highT]);

    const groupedSessions = await getPage<{ name: string }>(
      "sessions",
      "sort=track.asc&groupBy=daw&q=gts-"
    );
    expect(groupedSessions.rows.map((r) => r.name)).toEqual([
      "gts-zed",
      "gts-abe",
    ]);

    const highC = await mkCollection("grouped-coll-high");
    const lowC = await mkCollection("grouped-coll-low");
    for (const [c, s] of [
      [lowC, low.id],
      [highC, high.id],
    ] as const) {
      await request("owner", `/collections/${c}`, {
        method: "PATCH",
        body: JSON.stringify({ statusId: s }),
      });
    }
    const groupedColls = await getPage<{ id: number }>(
      "collections",
      "sort=status.asc&groupBy=priority&q=grouped-coll-"
    );
    expect(groupedColls.rows.map((r) => r.id)).toEqual([lowC, highC]);
  });

  it("puts null sort keys last in both directions, plain and grouped (bpm, lastSaveAt, upc)", async () => {
    requireProject();

    const none = await mkTrack("bpm-nulls-none");
    const slow = await mkTrack("bpm-nulls-slow");
    const fast = await mkTrack("bpm-nulls-fast");
    const slowSess = await mkSession({
      trackId: slow,
      main: true,
      tempo: "70",
    });
    const fastSess = await mkSession({
      trackId: fast,
      main: true,
      tempo: "180",
    });
    await db.insert(saves).values([
      {
        sessionId: slowSess.id,
        projectId: suite.projectId,
        fileUpdatedAt: new Date("2026-01-01T00:00:00.000Z"),
        source: "scan",
      },
      {
        sessionId: fastSess.id,
        projectId: suite.projectId,
        fileUpdatedAt: new Date("2026-02-01T00:00:00.000Z"),
        source: "scan",
      },
    ]);

    const ids = async (qs: string) =>
      (await getPage<{ id: number }>("tracks", `${qs}&q=bpm-nulls-`)).rows.map(
        (r) => r.id
      );
    expect(await ids("sort=bpm.desc")).toEqual([fast, slow, none]);
    expect(await ids("sort=bpm.asc")).toEqual([slow, fast, none]);
    expect(await ids("sort=bpm.desc&groupBy=priority")).toEqual([
      fast,
      slow,
      none,
    ]);
    expect(await ids("sort=lastSaveAt.desc")).toEqual([fast, slow, none]);

    const noneC = await mkCollection("upc-nulls-none");
    const lowC = await mkCollection("upc-nulls-low");
    const highC = await mkCollection("upc-nulls-high");
    for (const [c, upc] of [
      [lowC, "100000000000"],
      [highC, "900000000000"],
    ] as const) {
      await request("owner", `/collections/${c}`, {
        method: "PATCH",
        body: JSON.stringify({ upc }),
      });
    }
    const upcPage = await getPage<{ id: number }>(
      "collections",
      "sort=upc.desc&q=upc-nulls-"
    );
    expect(upcPage.rows.map((r) => r.id)).toEqual([highC, lowC, noneC]);
  });

  it("filters sessions by daw and by track", async () => {
    requireProject();

    const trackId = await mkTrack("session-filter-track");
    await mkSession({ name: "sf-ableton", daw: "ableton", trackId });
    await mkSession({ name: "sf-logic", daw: "logic-pro", trackId });

    const byDaw = await getPage<{ name: string }>(
      "sessions",
      "daw=logic-pro&q=sf-"
    );
    expect(byDaw.rows.map((r) => r.name)).toContain("sf-logic");
    expect(byDaw.rows.every((r) => r.name !== "sf-ableton")).toBe(true);

    const byTrack = await getPage<{ trackId: number | null }>(
      "sessions",
      `track=${trackId}`
    );
    expect(byTrack.rowCount).toBe(2);
    expect(byTrack.rows.every((r) => r.trackId === trackId)).toBe(true);
  });

  it("groups tracks by status: rows ordered by group, previewed, counts full", async () => {
    requireProject();

    const early = await mkStatus("GroupEarly", 20);
    const late = await mkStatus("GroupLate", 80);

    const earlyIds: number[] = [];
    for (let i = 0; i < 12; i++) {
      const id = await mkTrack(`grp-early-${i}`);
      await request("owner", `/tracks/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ statusId: early.id }),
      });
      earlyIds.push(id);
    }
    const lateId = await mkTrack("grp-late-0");
    await request("owner", `/tracks/${lateId}`, {
      method: "PATCH",
      body: JSON.stringify({ statusId: late.id }),
    });

    const page = await getPage<{ id: number; statusId: number | null }>(
      "tracks",
      "groupBy=status&q=grp-"
    );

    const earlyGroup = page.groups.find((g) => g.key === String(early.id));
    const lateGroup = page.groups.find((g) => g.key === String(late.id));
    expect(earlyGroup?.label).toBe(early.name);
    // The summary counts the whole group, not just the previewed rows.
    expect(earlyGroup?.count).toBe(12);
    expect(lateGroup?.count).toBe(1);

    // Groups are ordered by status percentage: early (20) before late (80).
    const keyOrder = page.groups.map((g) => g.key);
    expect(keyOrder.indexOf(String(early.id))).toBeLessThan(
      keyOrder.indexOf(String(late.id))
    );

    // Each group contributes at most the preview size; the rows arrive grouped.
    const earlyRows = page.rows.filter((r) => r.statusId === early.id);
    expect(earlyRows.length).toBe(10);
    const firstLate = page.rows.findIndex((r) => r.statusId === late.id);
    const lastEarly = page.rows.map((r) => r.statusId).lastIndexOf(early.id);
    expect(lastEarly).toBeLessThan(firstLate);
  });

  it("returns no groups for absent, unknown, or Object.prototype groupBy keys", async () => {
    requireProject();
    expect((await getPage<unknown>("tracks", "q=grp-")).groups).toEqual([]);
    for (const entity of ["tracks", "collections", "sessions"] as const) {
      for (const key of ["nonsense", "constructor", "toString", "__proto__"]) {
        const page = await getPage<unknown>(entity, `groupBy=${key}`);
        expect(page.groups, `${entity} groupBy=${key}`).toEqual([]);
      }
    }
  });

  it("gates the paginated routes behind project membership", async () => {
    requireProject();

    for (const entity of ["tracks", "collections", "sessions"] as const) {
      const path = `/projects/${suite.projectId}/${entity}/paginated`;
      expect((await request("anonymous", path)).status).toBe(401);
      expect((await request("outsider", path)).status).toBe(404);
      expect((await request("viewer", path)).status).toBe(200);
    }
  });
});

describe("activity trail", () => {
  /** The project feed scoped to one entity, newest first. */
  async function entityFeed(entityType: string, entityId: number) {
    const res = await request(
      "owner",
      `/projects/${suite.projectId}/activity?entityType=${entityType}&entityId=${entityId}`
    );
    expect(res.status).toBe(200);
    return (await res.json()) as {
      action: string;
      changes: Record<string, { from: unknown; to: unknown }> | null;
    }[];
  }

  it("records create, update (with a field diff), and delete for a track", async () => {
    requireProject();

    const created = await request("owner", "/tracks", {
      method: "POST",
      body: JSON.stringify({
        title: "Trail Track",
        artists: ["A"],
        projectId: suite.projectId,
      }),
    });
    const track = await created.json();
    const levels = await levelIds();

    await request("owner", `/tracks/${track.id}`, {
      method: "PATCH",
      body: JSON.stringify({
        title: "Trail Renamed",
        priorityId: levels.High,
      }),
    });

    // A no-op patch writes no activity row.
    await request("owner", `/tracks/${track.id}`, {
      method: "PATCH",
      body: JSON.stringify({ title: "Trail Renamed" }),
    });

    await request("owner", `/tracks/${track.id}`, { method: "DELETE" });

    const feed = await (
      await request(
        "owner",
        `/projects/${suite.projectId}/activity?entityType=track&entityId=${track.id}`
      )
    ).json();

    const actions = feed.map((a: { action: string }) => a.action);
    expect(actions).toEqual(["deleted", "updated", "created"]);

    const updated = feed.find(
      (a: { action: string }) => a.action === "updated"
    );
    expect(updated.changes.title).toEqual({
      from: "Trail Track",
      to: "Trail Renamed",
    });
    expect(updated.changes.priorityId).toEqual({
      from: levels.None,
      to: levels.High,
    });
    expect(updated.user?.id).toBe(owner.userId);
    // The feed names who acted, not how to reach them.
    expect(updated.user).not.toHaveProperty("email");

    // The delete row survives the track being gone.
    expect(feed[0].action).toBe("deleted");
    expect(feed[0].entityId).toBe(track.id);
  });

  it("scopes the project feed and gates it by role", async () => {
    requireProject();
    const before = await (
      await request("owner", `/projects/${suite.projectId}/activity`)
    ).json();

    await request("owner", "/collections", {
      method: "POST",
      body: JSON.stringify({
        title: "Feed Collection",
        projectId: suite.projectId,
      }),
    });

    const after = await (
      await request("owner", `/projects/${suite.projectId}/activity?limit=5`)
    ).json();
    expect(after.length).toBeGreaterThan(0);
    expect(after.length).toBeLessThanOrEqual(5);
    expect(after[0].action).toBe("created");
    expect(after[0].entityType).toBe("collection");
    expect(after.length).toBeGreaterThanOrEqual(Math.min(before.length + 1, 5));

    await expectAccess("GET", `/projects/${suite.projectId}/activity`, {
      viewer: 200,
    });
  });

  it("quotes a comment, keeps the quote current, and drops it with the comment", async () => {
    requireProject();

    const track = await (
      await request("owner", "/tracks", {
        method: "POST",
        body: JSON.stringify({
          title: "Quoted Track",
          artists: ["A"],
          projectId: suite.projectId,
        }),
      })
    ).json();

    const comment = await (
      await request("owner", "/comments", {
        method: "POST",
        body: JSON.stringify({
          targetType: "track",
          targetId: track.id,
          content: "Bridge needs another bar of air before the drop.",
        }),
      })
    ).json();

    const feedFor = async () =>
      (await (
        await request(
          "owner",
          `/projects/${suite.projectId}/activity?entityType=track&entityId=${track.id}`
        )
      ).json()) as {
        action: string;
        entityName: string | null;
        comment: {
          excerpt: string;
          positionMs: number | null;
          version: number | null;
          fromGuest: boolean;
        } | null;
      }[];

    const [entry] = await feedFor();
    expect(entry!.action).toBe("commented");
    expect(entry!.entityName).toBe("Quoted Track");
    expect(entry!.comment).toEqual({
      excerpt: "Bridge needs another bar of air before the drop.",
      positionMs: null,
      version: null,
      fromGuest: false,
    });

    // The excerpt is read at query time, so an edit is reflected.
    await request("owner", `/comments/${comment.id}`, {
      method: "PATCH",
      body: JSON.stringify({ content: "Second verse needs more air." }),
    });
    expect((await feedFor())[0]!.comment!.excerpt).toBe(
      "Second verse needs more air."
    );

    // Deleting the comment cascades its activity row away.
    await request("owner", `/comments/${comment.id}`, { method: "DELETE" });
    expect((await feedFor()).some((a) => a.action === "commented")).toBe(false);
  });

  it("records diffs for labels, collection tracklists, status updates, bulk patches, and notes without notesText", async () => {
    requireProject();
    const first = await mkTrack("Activity Diff One");
    const second = await mkTrack("Activity Diff Two");
    const collectionId = await mkCollection("Activity Tracklist Collection");
    const status = await mkStatus("Activity Mixing", 40);
    const levels = await levelIds();

    expect(
      (
        await request("owner", `/tracks/${first}/labels`, {
          method: "PUT",
          body: JSON.stringify({ names: ["needs mix"] }),
        })
      ).status
    ).toBe(200);
    expect(
      (
        await request("owner", `/collections/${collectionId}/tracks`, {
          method: "POST",
          body: JSON.stringify({ trackId: first }),
        })
      ).status
    ).toBe(200);
    expect(
      (
        await request("owner", `/statuses/${status.id}`, {
          method: "PATCH",
          body: JSON.stringify({ percentage: 60 }),
        })
      ).status
    ).toBe(200);
    expect(
      (
        await request("owner", "/tracks/bulk", {
          method: "PATCH",
          body: JSON.stringify({
            projectId: suite.projectId,
            selection: { ids: [first, second] },
            patch: { priorityId: levels.High },
          }),
        })
      ).status
    ).toBe(200);
    expect(
      (
        await request("owner", `/tracks/${second}`, {
          method: "PATCH",
          body: JSON.stringify({
            notes: [
              { type: "paragraph", content: [{ type: "text", text: "Hi" }] },
            ],
          }),
        })
      ).status
    ).toBe(200);

    const firstUpdates = (await entityFeed("track", first)).filter(
      (a) => a.action === "updated"
    );
    expect(firstUpdates.some((a) => a.changes?.labels?.to)).toBe(true);
    expect(
      firstUpdates.find((a) => a.changes?.priorityId)?.changes?.priorityId
    ).toEqual({ from: levels.None, to: levels.High });

    const secondNotes = (await entityFeed("track", second)).find(
      (a) => a.action === "updated" && a.changes && "notes" in a.changes
    );
    expect(secondNotes?.changes).not.toHaveProperty("notesText");

    const collUpdated = (await entityFeed("collection", collectionId)).find(
      (a) => a.action === "updated"
    );
    expect(collUpdated!.changes!.tracks).toEqual({
      from: [],
      to: ["Activity Diff One"],
    });

    const projUpdated = (await entityFeed("project", suite.projectId)).find(
      (a) => a.action === "updated" && a.changes && "status" in a.changes
    );
    expect(projUpdated!.changes!.status).toEqual({
      from: `${status.name} 40%`,
      to: `${status.name} 60%`,
    });
  });
});

describe("archiving a project", () => {
  it("is the owner's to do and undo, logged once, and leaves the project open", async () => {
    requireProject();
    const path = `/projects/${suite.projectId}`;
    const act = (who: "owner" | "editor", verb: string) =>
      request(who, `${path}/${verb}`, { method: "POST" });
    const mine = async () =>
      (
        (await (await request("viewer", "/me/projects")).json()) as {
          id: number;
          archivedAt: string | null;
        }[]
      ).find((p) => p.id === suite.projectId);

    expect((await act("editor", "archive")).status).toBe(403);

    const archived = await act("owner", "archive");
    expect(archived.status).toBe(200);
    expect((await archived.json()).archivedAt).toBeTruthy();
    expect((await act("owner", "archive")).status).toBe(200);
    expect((await mine())?.archivedAt).toBeTruthy();
    expect((await request("viewer", path)).status).toBe(200);

    expect((await (await act("owner", "unarchive")).json()).archivedAt).toBe(
      null
    );
    expect((await mine())?.archivedAt).toBeNull();

    const activity = (await (
      await request("owner", `${path}/activity?entityType=project`)
    ).json()) as { action: string }[];
    expect(
      activity
        .map((a) => a.action)
        .filter((a) => a === "archived" || a === "unarchived")
    ).toEqual(["unarchived", "archived"]);
  });
});

describe("labels", () => {
  it("creates, assigns across entities, updates, enforces uniqueness, and deletes project labels", async () => {
    requireProject();

    const created = await request(
      "owner",
      `/projects/${suite.projectId}/labels`,
      {
        method: "POST",
        body: JSON.stringify({ name: "needs vocals", colourHex: "#FF8800" }),
      }
    );
    expect(created.status).toBe(201);
    const label = await created.json();
    expect(label.name).toBe("needs vocals");

    const again = await request(
      "owner",
      `/projects/${suite.projectId}/labels`,
      { method: "POST", body: JSON.stringify({ name: "needs vocals" }) }
    );
    expect(again.status).toBe(409);

    const trackId = await mkTrack("Labelled Track");
    const collectionId = await mkCollection("Cross Collection");
    const session = await mkSession({ name: "Cross Session" });

    const set = await request("owner", `/tracks/${trackId}/labels`, {
      method: "PUT",
      body: JSON.stringify({
        labelIds: [label.id],
        names: ["sample clearance"],
      }),
    });
    expect(set.status).toBe(200);
    expect((await set.json()).map((l: { name: string }) => l.name)).toEqual([
      "needs vocals",
      "sample clearance",
    ]);

    for (const path of [
      `/collections/${collectionId}/labels`,
      `/sessions/${session.id}/labels`,
    ]) {
      expect(
        (
          await request("owner", path, {
            method: "PUT",
            body: JSON.stringify({ labelIds: [label.id] }),
          })
        ).status
      ).toBe(200);
    }

    const listed = await request(
      "viewer",
      `/projects/${suite.projectId}/labels`
    );
    expect(
      (await listed.json()).find((l: { id: number }) => l.id === label.id)
    ).toMatchObject({ counts: { tracks: 1, collections: 1, sessions: 1 } });

    const renamed = await request(
      "owner",
      `/projects/${suite.projectId}/labels/${label.id}`,
      {
        method: "PATCH",
        body: JSON.stringify({ name: "needs vox", colourHex: "#AABBCC" }),
      }
    );
    expect(renamed.status).toBe(200);
    expect(await renamed.json()).toMatchObject({
      name: "needs vox",
      colourHex: "#AABBCC",
    });

    expect(
      (
        await request(
          "owner",
          `/projects/${suite.projectId}/labels/${label.id}`,
          {
            method: "PATCH",
            body: JSON.stringify({ name: "sample clearance" }),
          }
        )
      ).status
    ).toBe(409);
    expect(
      (
        await request(
          "owner",
          `/projects/${suite.projectId}/labels/${label.id}`,
          { method: "PATCH", body: JSON.stringify({ colourHex: "red" }) }
        )
      ).status
    ).toBe(400);

    // Deleting the label cascades it off every entity it was on.
    const del = await request(
      "owner",
      `/projects/${suite.projectId}/labels/${label.id}`,
      { method: "DELETE" }
    );
    expect(del.status).toBe(204);
    const collDetail = await (
      await request("viewer", `/collections/${collectionId}`)
    ).json();
    expect(collDetail.labels).toEqual([]);
  });

  it("rejects assigning or patching a label from another project with 404", async () => {
    requireProject();
    const other = await throwawayProject("Label Foreign");
    const foreign = await requestAs(
      other.owner,
      `/projects/${other.id}/labels`,
      { method: "POST", body: JSON.stringify({ name: "foreign" }) }
    );
    const foreignId = (await foreign.json()).id as number;

    const trackId = await mkTrack("Guard Track");
    expect(
      (
        await request("owner", `/tracks/${trackId}/labels`, {
          method: "PUT",
          body: JSON.stringify({ labelIds: [foreignId] }),
        })
      ).status
    ).toBe(404);
    expect(
      (
        await request(
          "owner",
          `/projects/${suite.projectId}/labels/${foreignId}`,
          { method: "PATCH", body: JSON.stringify({ name: "taken" }) }
        )
      ).status
    ).toBe(404);
  });

  it("gates label endpoints by role", async () => {
    requireProject();
    const trackId = await mkTrack("Label Gate Track");

    await expectAccess("GET", `/projects/${suite.projectId}/labels`, {
      viewer: 200,
    });
    await expectAccess(
      "POST",
      `/projects/${suite.projectId}/labels`,
      { viewer: 403, editor: 201 },
      { name: `gate ${Date.now()}` }
    );
    await expectAccess(
      "PUT",
      `/tracks/${trackId}/labels`,
      { viewer: 403, editor: 200 },
      { labelIds: [] }
    );

    const made = await request("owner", `/projects/${suite.projectId}/labels`, {
      method: "POST",
      body: JSON.stringify({ name: `gate patch ${Date.now()}` }),
    });
    const labelId = (await made.json()).id as number;
    await expectAccess(
      "PATCH",
      `/projects/${suite.projectId}/labels/${labelId}`,
      { viewer: 403, editor: 200 },
      { colourHex: "#112233" }
    );
  });
});

describe("saved views", () => {
  it("creates, lists, overwrites, validates kind, and deletes a saved view", async () => {
    requireProject();

    const created = await request(
      "owner",
      `/projects/${suite.projectId}/saved-views`,
      {
        method: "POST",
        body: JSON.stringify({
          name: "Mixing queue",
          kind: "track",
          config: { query: "status=3&sort=priority.desc" },
        }),
      }
    );
    expect(created.status).toBe(201);
    const view = await created.json();
    expect(view.name).toBe("Mixing queue");
    expect(view.config.query).toBe("status=3&sort=priority.desc");
    expect(view.ownerId).toBe(owner.userId);
    expect(view.shared).toBe(false);

    // Listing is scoped to the kind and rejects plural kinds.
    const list = await (
      await request(
        "owner",
        `/projects/${suite.projectId}/saved-views?kind=track`
      )
    ).json();
    expect(list.find((v: { id: number }) => v.id === view.id)).toBeTruthy();
    const otherKind = await (
      await request(
        "owner",
        `/projects/${suite.projectId}/saved-views?kind=collection`
      )
    ).json();
    expect(
      otherKind.find((v: { id: number }) => v.id === view.id)
    ).toBeUndefined();
    expect(
      (
        await request(
          "viewer",
          `/projects/${suite.projectId}/saved-views?kind=tracks`
        )
      ).status
    ).toBe(400);

    // Re-creating the same name+kind overwrites the config, not a duplicate.
    const overwrite = await request(
      "owner",
      `/projects/${suite.projectId}/saved-views`,
      {
        method: "POST",
        body: JSON.stringify({
          name: "Mixing queue",
          kind: "track",
          config: { query: "daw=ableton" },
        }),
      }
    );
    expect(overwrite.status).toBe(201);
    expect((await overwrite.json()).id).toBe(view.id);

    const patched = await request(
      "owner",
      `/projects/${suite.projectId}/saved-views/${view.id}`,
      {
        method: "PATCH",
        body: JSON.stringify({ name: "Renamed queue" }),
      }
    );
    expect(patched.status).toBe(200);
    expect((await patched.json()).name).toBe("Renamed queue");

    const deleted = await request(
      "owner",
      `/projects/${suite.projectId}/saved-views/${view.id}`,
      { method: "DELETE" }
    );
    expect(deleted.status).toBe(204);
    const afterDelete = await (
      await request(
        "owner",
        `/projects/${suite.projectId}/saved-views?kind=track`
      )
    ).json();
    expect(
      afterDelete.find((v: { id: number }) => v.id === view.id)
    ).toBeUndefined();
  });

  it("gates saved-view endpoints by role", async () => {
    requireProject();
    await expectAccess("GET", `/projects/${suite.projectId}/saved-views`, {
      viewer: 200,
    });
    await expectAccess(
      "POST",
      `/projects/${suite.projectId}/saved-views`,
      { viewer: 403, editor: 201 },
      { name: `gate ${Date.now()}`, kind: "session", config: { query: "" } }
    );
  });
});

describe("saved view ownership", () => {
  type ListedView = {
    id: number;
    name: string;
    ownerId: string;
    shared: boolean;
    canShare: boolean;
    canDelete: boolean;
    owner: { id: string; name: string };
  };

  const viewsPath = () => `/projects/${suite.projectId}/saved-views`;
  const viewPath = (id: number) => `${viewsPath()}/${id}`;

  /** Saves a private track view as `as` and returns the row. */
  async function saveView(
    as: (path: string, init: RequestInit) => Response | Promise<Response>,
    name: string,
    query = ""
  ): Promise<ListedView> {
    const res = await as(viewsPath(), {
      method: "POST",
      body: JSON.stringify({ name, kind: "track", config: { query } }),
    });
    expect(res.status).toBe(201);
    return res.json();
  }
  const asOwner = (path: string, init: RequestInit) =>
    request("owner", path, init);
  const asEditor = (path: string, init: RequestInit) =>
    request("editor", path, init);

  async function listAs(
    send: (path: string) => Response | Promise<Response>
  ): Promise<ListedView[]> {
    const res = await send(viewsPath());
    expect(res.status).toBe(200);
    return res.json();
  }

  async function storedView(id: number) {
    const [row] = await db
      .select()
      .from(savedViews)
      .where(eq(savedViews.id, id));
    return row;
  }

  /** An admin of the suite project, signed up for the one test that needs it. */
  async function seedAdmin(label: string) {
    const admin = await signUpAndSignIn(`Saved View ${label} Admin`);
    await seedMember(admin, "admin");
    return admin;
  }

  it("lists the caller's own views and every shared one, each with its owner", async () => {
    requireProject();
    const stamp = Date.now();
    const editorPrivate = await saveView(asEditor, `Editor private ${stamp}`);
    const editorShared = await saveView(asEditor, `Editor shared ${stamp}`);
    const shared = await request("editor", viewPath(editorShared.id), {
      method: "PATCH",
      body: JSON.stringify({ shared: true }),
    });
    expect(shared.status).toBe(200);
    expect((await shared.json()).shared).toBe(true);
    const ownerPrivate = await saveView(asOwner, `Owner private ${stamp}`);
    // A viewer cannot save a view, but keeps one saved while an editor.
    const [viewerOwn] = await db
      .insert(savedViews)
      .values({
        projectId: suite.projectId,
        ownerId: viewer.userId,
        name: `Viewer own ${stamp}`,
        kind: "track",
        config: { query: "" },
      })
      .returning();

    const asViewer = await listAs((path) => request("viewer", path));
    const viewerIds = asViewer.map((v) => v.id);
    expect(viewerIds).toContain(viewerOwn!.id);
    expect(viewerIds).toContain(editorShared.id);
    expect(viewerIds).not.toContain(editorPrivate.id);
    expect(viewerIds).not.toContain(ownerPrivate.id);
    expect(asViewer.find((v) => v.id === editorShared.id)?.owner).toEqual({
      id: editor.userId,
      name: editor.name,
    });

    // Outranking the owner lets an admin change a view, not see a private one.
    const ownerIds = (await listAs((path) => request("owner", path))).map(
      (v) => v.id
    );
    expect(ownerIds).toContain(ownerPrivate.id);
    expect(ownerIds).toContain(editorShared.id);
    expect(ownerIds).not.toContain(editorPrivate.id);
  });

  it("lets only a view's owner share or unshare it", async () => {
    requireProject();
    const stamp = Date.now();
    const ownView = await saveView(asEditor, `Editor sharing ${stamp}`);
    const ownerView = await saveView(asOwner, `Owner sharing ${stamp}`);
    const ownerShared = await request("owner", viewPath(ownerView.id), {
      method: "PATCH",
      body: JSON.stringify({ shared: true }),
    });
    expect(ownerShared.status).toBe(200);

    const unshared = await request("editor", viewPath(ownView.id), {
      method: "PATCH",
      body: JSON.stringify({ shared: false }),
    });
    expect(unshared.status).toBe(200);
    expect((await unshared.json()).shared).toBe(false);

    // An editor who can see another member's shared view still cannot touch
    // it, and learns no more than a missing view would tell them.
    for (const body of [{ shared: false }, { name: "Taken over" }]) {
      const res = await request("editor", viewPath(ownerView.id), {
        method: "PATCH",
        body: JSON.stringify(body),
      });
      expect(res.status).toBe(404);
    }
    expect(await storedView(ownerView.id)).toMatchObject({
      name: `Owner sharing ${stamp}`,
      shared: true,
    });
  });

  it("lets an admin edit another member's view but not share it", async () => {
    requireProject();
    const admin = await seedAdmin("Sharing");
    const editorView = await saveView(asEditor, `Editor admin ${Date.now()}`);

    const shareRes = await requestAs(admin, viewPath(editorView.id), {
      method: "PATCH",
      body: JSON.stringify({ name: "Admin shared it", shared: true }),
    });
    expect(shareRes.status).toBe(403);
    expect(await storedView(editorView.id)).toMatchObject({
      name: editorView.name,
      shared: false,
    });

    const renamed = await requestAs(admin, viewPath(editorView.id), {
      method: "PATCH",
      body: JSON.stringify({ name: "Admin renamed it" }),
    });
    expect(renamed.status).toBe(200);
    expect(await renamed.json()).toMatchObject({
      name: "Admin renamed it",
      ownerId: editor.userId,
    });

    // With no view behind the id there is nothing to refuse sharing on.
    const missing = await requestAs(admin, viewPath(2_000_000_000), {
      method: "PATCH",
      body: JSON.stringify({ shared: true }),
    });
    expect(missing.status).toBe(404);
  });

  it("lets a view's owner or an admin delete it, and nobody else", async () => {
    requireProject();
    const admin = await seedAdmin("Delete");
    const stamp = Date.now();
    const ownerView = await saveView(asOwner, `Owner delete ${stamp}`);
    const editorView = await saveView(asEditor, `Editor delete ${stamp}`);
    const ownEditorView = await saveView(asEditor, `Editor own ${stamp}`);

    const refused = await request("editor", viewPath(ownerView.id), {
      method: "DELETE",
    });
    expect(refused.status).toBe(404);
    expect(await storedView(ownerView.id)).toBeDefined();

    const byAdmin = await requestAs(admin, viewPath(editorView.id), {
      method: "DELETE",
    });
    expect(byAdmin.status).toBe(204);
    expect(await storedView(editorView.id)).toBeUndefined();

    const byOwner = await request("editor", viewPath(ownEditorView.id), {
      method: "DELETE",
    });
    expect(byOwner.status).toBe(204);
    expect(await storedView(ownEditorView.id)).toBeUndefined();
  });

  it("keeps same-named views from different members apart", async () => {
    requireProject();
    const name = `Same name ${Date.now()}`;
    const editorView = await saveView(asEditor, name, "sort=title.asc");
    const ownerView = await saveView(asOwner, name, "sort=title.desc");
    expect(ownerView.id).not.toBe(editorView.id);

    const overwritten = await saveView(asEditor, name, "daw=ableton");
    expect(overwritten.id).toBe(editorView.id);
    expect((await storedView(editorView.id))?.config.query).toBe("daw=ableton");
    expect((await storedView(ownerView.id))?.config.query).toBe(
      "sort=title.desc"
    );
  });

  it("keeps a departed member's views, and their shared ones stay listed", async () => {
    requireProject();
    const leaver = await signUpAndSignIn("Saved View Leaver");
    await seedMember(leaver, "editor");
    const asLeaver = (path: string, init: RequestInit) =>
      requestAs(leaver, path, init);
    const view = await saveView(asLeaver, `Leaver shared ${Date.now()}`);
    const shared = await requestAs(leaver, viewPath(view.id), {
      method: "PATCH",
      body: JSON.stringify({ shared: true }),
    });
    expect(shared.status).toBe(200);

    const left = await requestAs(leaver, `/projects/${suite.projectId}/leave`, {
      method: "POST",
    });
    expect(left.status).toBe(200);

    const listed = await listAs((path) => request("viewer", path));
    expect(listed.find((v) => v.id === view.id)?.owner).toEqual({
      id: leaver.userId,
      name: leaver.name,
    });
  });

  it("returns caller-specific canShare and canDelete permissions across GET, POST, and PATCH", async () => {
    requireProject();
    const admin = await seedAdmin("Permissions");
    const stamp = Date.now();

    const editorView = await saveView(asEditor, `Perms editor ${stamp}`);
    expect(editorView).toMatchObject({ canShare: true, canDelete: true });

    const sharedRes = await request("editor", viewPath(editorView.id), {
      method: "PATCH",
      body: JSON.stringify({ shared: true }),
    });
    expect(sharedRes.status).toBe(200);
    expect(await sharedRes.json()).toMatchObject({
      canShare: true,
      canDelete: true,
    });

    const ownerView = await saveView(asOwner, `Perms owner ${stamp}`);
    expect(ownerView).toMatchObject({ canShare: true, canDelete: true });
    const ownerShared = await request("owner", viewPath(ownerView.id), {
      method: "PATCH",
      body: JSON.stringify({ shared: true }),
    });
    expect(ownerShared.status).toBe(200);

    // A viewer keeps views saved while an editor, but cannot share or delete them.
    const [viewerOwn] = await db
      .insert(savedViews)
      .values({
        projectId: suite.projectId,
        ownerId: viewer.userId,
        name: `Perms viewer own ${stamp}`,
        kind: "track",
        config: { query: "" },
      })
      .returning();

    const permsById = (views: ListedView[]) =>
      new Map(
        views.map((v) => [
          v.id,
          { canShare: v.canShare, canDelete: v.canDelete },
        ])
      );

    // Viewer: neither own nor shared views grant share or delete.
    const viewerPerms = permsById(
      await listAs((path) => request("viewer", path))
    );
    expect(viewerPerms.get(viewerOwn!.id)).toEqual({
      canShare: false,
      canDelete: false,
    });
    expect(viewerPerms.get(editorView.id)).toEqual({
      canShare: false,
      canDelete: false,
    });

    // Editor: full permissions on own view, none on another member's shared view.
    const editorPerms = permsById(
      await listAs((path) => request("editor", path))
    );
    expect(editorPerms.get(editorView.id)).toEqual({
      canShare: true,
      canDelete: true,
    });
    expect(editorPerms.get(ownerView.id)).toEqual({
      canShare: false,
      canDelete: false,
    });

    // Admin: may delete/edit another member's shared view, but never share it.
    const adminPerms = permsById(
      await listAs((path) => requestAs(admin, path))
    );
    expect(adminPerms.get(editorView.id)).toEqual({
      canShare: false,
      canDelete: true,
    });

    // PATCH by an admin on another member's view returns the admin's permissions.
    const adminPatched = await requestAs(admin, viewPath(editorView.id), {
      method: "PATCH",
      body: JSON.stringify({ name: `Perms editor renamed ${stamp}` }),
    });
    expect(adminPatched.status).toBe(200);
    expect(await adminPatched.json()).toMatchObject({
      canShare: false,
      canDelete: true,
    });
  });
});

describe("plugin inventory and sessions by device", () => {
  const structure = (
    tracks: { name: string; devices: string[] }[],
    plugins?: Record<string, { host: string; manufacturer?: string }>
  ): Record<string, unknown> => ({
    tracks: tracks.map((t) => ({ kind: "audio", ...t })),
    clips: { audio: 0, midi: 0 },
    ...(plugins ? { plugins } : {}),
  });

  it("aggregates device counts, plugin vs builtin origin, and ambiguous-origin merging", async () => {
    requireProject();

    const ambiguous = `Ambiguous Device ${Date.now()}`;
    const a = await mkSession({
      name: `plugins A ${Date.now()}`,
      structure: structure(
        [
          { name: "Vox", devices: ["Serum 2", "Serum 2", "Reverb"] },
          { name: "Bass", devices: ["Serum 2", ambiguous] },
        ],
        {
          "Serum 2": { host: "vst3", manufacturer: "Xfer Records" },
          [ambiguous]: { host: "au" },
        }
      ),
    });
    const b = await mkSession({
      name: `plugins B ${Date.now()}`,
      structure: structure([{ name: "Keys", devices: ["Serum 2", ambiguous] }]),
    });
    await mkSession({ name: `plugins none ${Date.now()}` });

    const res = await request("owner", `/projects/${suite.projectId}/plugins`);
    expect(res.status).toBe(200);
    const rows = (await res.json()) as {
      name: string;
      sessions: number;
      tracks: number;
      sessionIds: number[];
      sessionTracks: number[];
      origin: string;
      host?: string;
      manufacturer?: string;
    }[];

    const byName = new Map(rows.map((r) => [r.name, r]));
    const serum = [
      { id: a.id, tracks: 3 },
      { id: b.id, tracks: 1 },
    ].sort((x, y) => x.id - y.id);
    expect(byName.get("Serum 2")).toEqual({
      name: "Serum 2",
      sessions: 2,
      tracks: 4,
      sessionIds: serum.map((s) => s.id),
      sessionTracks: serum.map((s) => s.tracks),
      origin: "plugin",
      host: "vst3",
      manufacturer: "Xfer Records",
    });
    expect(byName.get("Reverb")).toMatchObject({ origin: "builtin" });
    expect(byName.get("Reverb")?.host).toBeUndefined();
    expect(byName.get(ambiguous)).toMatchObject({
      sessions: 2,
      tracks: 2,
      origin: "plugin",
      host: "au",
    });
  });

  it("lists sessions carrying a device in set order, isolated by project and readable by viewers", async () => {
    requireProject();

    const device = `Serum 2 Sessions ${Date.now()}`;
    const withDevice = await mkSession({
      name: `has device ${Date.now()}`,
      structure: structure([
        { name: "Zeta", devices: [device] },
        { name: "Alpha", devices: [device] },
        { name: "Other", devices: ["Reverb"] },
      ]),
    });
    await mkSession({
      name: `no device ${Date.now()}`,
      structure: structure([{ name: "Solo", devices: ["Reverb"] }]),
    });

    const res = await request(
      "owner",
      `/projects/${suite.projectId}/plugins/sessions?device=${encodeURIComponent(device)}`
    );
    expect(res.status).toBe(200);
    const rows = (await res.json()) as { id: number; onTracks: string[] }[];
    expect(rows).toEqual([
      expect.objectContaining({
        id: withDevice.id,
        onTracks: ["Zeta", "Alpha"],
      }),
    ]);

    expect(
      (await request("owner", `/projects/${suite.projectId}/plugins/sessions`))
        .status
    ).toBe(400);

    const other = await throwawayProject();
    const otherRes = await requestAs(
      other.owner,
      `/projects/${other.id}/plugins/sessions?device=${encodeURIComponent(device)}`
    );
    expect(await otherRes.json()).toEqual([]);

    await expectAccess("GET", `/projects/${suite.projectId}/plugins`, {
      viewer: 200,
    });
    await expectAccess(
      "GET",
      `/projects/${suite.projectId}/plugins/sessions?device=x`,
      { viewer: 200 }
    );
  });
});

describe("project samples", () => {
  type Usage = {
    path: string;
    kind: string;
    sessions: number;
    sessionIds: number[];
    missing: boolean;
  };

  /** A directory no other test in the shared project reaches. */
  const uniquePath = (name: string) =>
    `/samples/${Date.now()}-${Math.random().toString(36).slice(2)}/${name}`;

  const sample = (
    path: string,
    kind: SessionSample["kind"] = "project",
    status: SessionSample["status"] = "present"
  ): SessionSample => ({ path, kind, status });

  const saveAt = (sessionId: number, updatedAt: Date) =>
    db.update(sessions).set({ updatedAt }).where(eq(sessions.id, sessionId));

  const usageOf = async (
    prefix: string,
    actor: Actor = owner,
    id: number = suite.projectId
  ) => {
    const res = await requestAs(actor, `/projects/${id}/samples`);
    expect(res.status).toBe(200);
    return ((await res.json()) as Usage[]).filter((row) =>
      row.path.startsWith(prefix)
    );
  };

  const sessionsOf = async (
    path: string,
    actor: Actor = owner,
    id: number = suite.projectId
  ) => {
    const res = await requestAs(
      actor,
      `/projects/${id}/samples/sessions?path=${encodeURIComponent(path)}`
    );
    expect(res.status).toBe(200);
    return (await res.json()) as {
      id: number;
      name: string;
      daw: string;
      updatedAt: string;
      trackId: number | null;
      trackTitle: string | null;
      status: string;
    }[];
  };

  it("groups sample usage by path, aggregates missing status, and takes the newest save's kind", async () => {
    requireProject();

    const dir = uniquePath("group");
    const kick = `${dir}/kick.wav`;
    const snare = `${dir}/snare.wav`;
    const hat = `${dir}/hat.wav`;
    const older = await mkSession({
      name: "ps-one",
      samples: [sample(kick, "project", "present"), sample(snare)],
    });
    const newer = await mkSession({
      name: "ps-two",
      samples: [sample(kick, "outside", "missing"), sample(hat)],
    });
    await saveAt(older.id, new Date(Date.now() - 120_000));
    await saveAt(newer.id, new Date(Date.now() - 60_000));

    const rows = await usageOf(dir);

    expect(rows.map((row) => [row.path, row.sessions])).toEqual([
      [kick, 2],
      [hat, 1],
      [snare, 1],
    ]);
    expect(rows[0]).toMatchObject({ kind: "outside", missing: true });
    expect(rows[1]?.missing).toBe(false);
    expect(rows[0]?.sessionIds.slice().sort()).toEqual(
      [older.id, newer.id].sort()
    );
  });

  it("lists sessions carrying a path newest first, handles URL-reserved chars, and validates path", async () => {
    requireProject();

    const path = `${uniquePath("odd")}/Kick #1 & Snare? 100%.wav`;
    const trackId = await mkTrack("ps-track");
    const stale = await mkSession({
      name: "ps-stale",
      samples: [sample(path, "project", "missing")],
    });
    const fresh = await mkSession({
      name: "ps-fresh",
      trackId,
      samples: [sample(path, "project", "present")],
    });
    await saveAt(stale.id, new Date(Date.now() - 60_000));
    await saveAt(fresh.id, new Date(Date.now() + 60_000));

    const rows = await sessionsOf(path);
    expect(rows.map((row) => row.id)).toEqual([fresh.id, stale.id]);
    expect(rows[0]).toMatchObject({
      name: "ps-fresh",
      trackId,
      trackTitle: "ps-track",
      status: "present",
    });
    expect(rows[1]).toMatchObject({ trackId: null, status: "missing" });

    expect(await sessionsOf(uniquePath("absent"))).toEqual([]);
    expect(
      (await request("owner", `/projects/${suite.projectId}/samples/sessions`))
        .status
    ).toBe(400);
    expect(
      (
        await request(
          "owner",
          `/projects/${suite.projectId}/samples/sessions?path=`
        )
      ).status
    ).toBe(400);
  });

  it("isolates sample reads to the caller's project and allows viewers", async () => {
    requireProject();

    const dir = uniquePath("isolated");
    const path = `${dir}/shared.wav`;
    await mkSession({ name: "ps-here", samples: [sample(path)] });

    const other = await throwawayProject();
    const created = await requestAs(other.owner, "/sessions", {
      method: "POST",
      body: JSON.stringify({
        name: "ps-there",
        daw: "ableton",
        projectId: other.id,
        samples: [sample(path)],
      }),
    });
    const there = (await created.json()) as { id: number };

    const inOther = await usageOf(dir, other.owner, other.id);
    expect(inOther).toHaveLength(1);
    expect(inOther[0]?.sessionIds).toEqual([there.id]);
    expect((await usageOf(dir))[0]?.sessions).toBe(1);

    await expectAccess("GET", `/projects/${suite.projectId}/samples`, {
      viewer: 200,
    });
    await expectAccess(
      "GET",
      `/projects/${suite.projectId}/samples/sessions?path=x`,
      { viewer: 200 }
    );
  });
});

describe("project saves feed", () => {
  /** A save's `meta`, filled in exactly as `saveFromSession` fills it: every field present. */
  const fullMeta = (tempo: string) => ({
    tempo,
    timeSignature: null,
    rootNote: null,
    scale: null,
    tracksCount: null,
    scenesCount: null,
    dawVersion: null,
    samplePaths: null,
    structure: null,
  });

  /** Records one save against a session, by the path the session was made with. */
  async function observe(localFilepath: string, at: number, tempo?: string) {
    const [session] = await db
      .select({ id: sessions.id })
      .from(sessions)
      .where(
        and(
          eq(sessions.projectId, suite.projectId),
          eq(sessions.localFilepath, localFilepath)
        )
      );
    const stored = await recordRevisions([
      {
        sessionId: session!.id,
        projectId: suite.projectId,
        fileUpdatedAt: new Date(at),
        source: "scan",
        ...(tempo == null ? {} : { meta: fullMeta(tempo) }),
      },
    ]);
    expect(stored).toBe(1);
  }

  it("answers newest first with previousMeta, owning session/track, and limit bounds", async () => {
    requireProject();

    const trackId = await mkTrack(`Feed Track ${Date.now()}`);
    const localFilepath = `/mix/feed-${Date.now()}.als`;
    const session = await mkSession({
      name: `Feed Session ${Date.now()}`,
      localFilepath,
      trackId,
    });

    const first = Date.UTC(2026, 4, 1, 10, 0, 0);
    const second = Date.UTC(2026, 4, 2, 10, 0, 0);
    await observe(localFilepath, first, "120");
    await observe(localFilepath, second, "125");

    const res = await request("viewer", `/projects/${suite.projectId}/saves`);
    expect(res.status).toBe(200);
    const rows = (await res.json()) as {
      sessionId: number;
      fileUpdatedAt: string;
      previousMeta: unknown | null;
      session: { id: number; trackId: number | null };
    }[];

    const ours = rows
      .filter((r) => r.sessionId === session.id)
      .sort((a, b) => b.fileUpdatedAt.localeCompare(a.fileUpdatedAt));
    expect(ours).toHaveLength(2);
    expect(new Date(ours[0]!.fileUpdatedAt).getTime()).toBe(second);
    expect(new Date(ours[1]!.fileUpdatedAt).getTime()).toBe(first);
    expect(ours[0]!.previousMeta).not.toBeNull();
    expect(ours[1]!.previousMeta).toBeNull();
    expect(ours[0]!.session).toMatchObject({ id: session.id, trackId });

    expect(
      (await request("viewer", `/projects/${suite.projectId}/saves?limit=101`))
        .status
    ).toBe(400);
    expect(
      (await request("viewer", `/projects/${suite.projectId}/saves?limit=100`))
        .status
    ).toBe(200);
    expect(
      (
        await request(
          "viewer",
          `/projects/${suite.projectId}/saves?includeMeta=maybe`
        )
      ).status
    ).toBe(400);
  });

  it("computes server diff chips and omits meta/previousMeta when includeMeta=false", async () => {
    requireProject();

    const localFilepath = `/mix/feed-slim-${Date.now()}.als`;
    const session = await mkSession({
      name: `Feed Slim Session ${Date.now()}`,
      localFilepath,
    });

    const first = Date.UTC(2026, 4, 3, 10, 0, 0);
    const second = Date.UTC(2026, 4, 4, 10, 0, 0);
    await observe(localFilepath, first, "120");
    await observe(localFilepath, second, "128");

    const fullRes = await request(
      "viewer",
      `/projects/${suite.projectId}/saves?limit=50`
    );
    expect(fullRes.status).toBe(200);
    const fullRows = (await fullRes.json()) as Array<{
      id: number;
      sessionId: number;
      meta?: unknown;
      previousMeta?: unknown;
      chips?: DiffChip[];
    }>;
    const fullOurs = fullRows.filter((r) => r.sessionId === session.id);
    expect(fullOurs).toHaveLength(2);
    expect("meta" in fullOurs[0]!).toBe(true);
    expect("previousMeta" in fullOurs[0]!).toBe(true);
    expect(fullOurs[0]!.chips).toEqual(
      diffSaves(fullMeta("120"), fullMeta("128"))
    );
    expect(fullOurs[1]!.chips).toEqual(diffSaves(null, fullMeta("120")));

    const slimRes = await request(
      "viewer",
      `/projects/${suite.projectId}/saves?limit=50&includeMeta=false`
    );
    expect(slimRes.status).toBe(200);
    const slimRows = (await slimRes.json()) as Array<{
      id: number;
      sessionId: number;
      meta?: unknown;
      previousMeta?: unknown;
      chips?: DiffChip[];
    }>;
    const slimOurs = slimRows.filter((r) => r.sessionId === session.id);
    expect(slimOurs).toHaveLength(2);
    for (const row of slimOurs) {
      expect("meta" in row).toBe(false);
      expect("previousMeta" in row).toBe(false);
    }
    expect(slimOurs[0]!.chips).toEqual(fullOurs[0]!.chips);
    expect(slimOurs[1]!.chips).toEqual(fullOurs[1]!.chips);
  });

  it("cuts serialized bytes on /saves?includeMeta=false and /today without shipping SaveMeta blobs", async () => {
    requireProject();

    const isolated = await throwawayProject("Slim Saves Benchmark");
    const sessionRes = await requestAs(isolated.owner, "/sessions", {
      method: "POST",
      body: JSON.stringify({
        daw: "ableton",
        projectId: isolated.id,
        name: "Heavy DAW Set",
        localFilepath: "/mix/heavy.als",
      }),
    });
    expect(sessionRes.status).toBe(201);
    const session = (await sessionRes.json()) as { id: number };

    const heavyMeta = (index: number) => ({
      tempo: String(118 + index),
      timeSignature: "4/4",
      rootNote: "C",
      scale: "minor",
      tracksCount: 24,
      scenesCount: 8,
      dawVersion: "12.1",
      samplePaths: Array.from(
        { length: 40 },
        (_, s) => `/Studio/Samples/Pack_${index}/Sample_${s}_24bit_48khz.wav`
      ),
      structure: {
        tracks: Array.from({ length: 24 }, (_, t) => ({
          id: t + 1,
          name: `Audio Track ${t} - Synth Stem`,
          kind: "audio" as const,
          color: `#${String(t % 10).repeat(6)}`,
          devices: [
            "EQ Eight",
            "FabFilter Pro-Q 3",
            "ValhallaRoom",
            "Compressor",
          ],
        })),
      },
    });

    const now = Date.now();
    await recordRevisions(
      Array.from({ length: TODAY_SAVE_LIMIT }, (_, i) => ({
        sessionId: session.id,
        projectId: isolated.id,
        fileUpdatedAt: new Date(now - (TODAY_SAVE_LIMIT - i) * 60_000),
        source: "scan" as const,
        meta: heavyMeta(i),
      }))
    );

    const [fullRes, slimRes, todayRes] = await Promise.all([
      requestAs(
        isolated.owner,
        `/projects/${isolated.id}/saves?limit=${TODAY_SAVE_LIMIT}`
      ),
      requestAs(
        isolated.owner,
        `/projects/${isolated.id}/saves?limit=${TODAY_SAVE_LIMIT}&includeMeta=false`
      ),
      requestAs(isolated.owner, `/projects/${isolated.id}/today`),
    ]);

    expect(fullRes.status).toBe(200);
    expect(slimRes.status).toBe(200);
    expect(todayRes.status).toBe(200);

    const [fullText, slimText, todayText] = await Promise.all([
      fullRes.text(),
      slimRes.text(),
      todayRes.text(),
    ]);

    const fullBytes = Buffer.byteLength(fullText, "utf8");
    const slimBytes = Buffer.byteLength(slimText, "utf8");
    const todayBytes = Buffer.byteLength(todayText, "utf8");

    expect(slimBytes).toBeLessThan(fullBytes * 0.1);
    expect(todayBytes).toBeLessThan(fullBytes * 0.15);

    const slimRows = JSON.parse(slimText) as Array<Record<string, unknown>>;
    expect(slimRows).toHaveLength(TODAY_SAVE_LIMIT);
    for (const row of slimRows) {
      expect("meta" in row).toBe(false);
      expect("previousMeta" in row).toBe(false);
      expect(Array.isArray(row.chips)).toBe(true);
    }

    const todayBody = JSON.parse(todayText) as {
      saves: Array<Record<string, unknown>>;
    };
    expect(todayBody.saves).toHaveLength(TODAY_SAVE_LIMIT);
    for (const row of todayBody.saves) {
      expect("meta" in row).toBe(false);
      expect("previousMeta" in row).toBe(false);
      expect(Array.isArray(row.chips)).toBe(true);
    }
  });

  it("buckets a 23:30 UTC save into the next day under Australia/Sydney", async () => {
    requireProject();

    const localFilepath = `/mix/feed-day-${Date.now()}.als`;
    const session = await mkSession({
      name: `Feed Day Session ${Date.now()}`,
      localFilepath,
    });
    const saveAt = Date.UTC(2026, 5, 10, 23, 30, 0);
    await observe(localFilepath, saveAt);

    const hasSession = async (qs: string) =>
      (
        (await (
          await request("viewer", `/projects/${suite.projectId}/saves?${qs}`)
        ).json()) as { sessionId: number }[]
      ).some((r) => r.sessionId === session.id);

    expect(await hasSession("day=2026-06-10&tz=UTC")).toBe(true);
    expect(await hasSession("day=2026-06-10&tz=Australia/Sydney")).toBe(false);
    expect(await hasSession("day=2026-06-11&tz=Australia/Sydney")).toBe(true);
  });

  it("deduplicates collection-filtered saves and gates access to project members", async () => {
    requireProject();

    const trackId = await mkTrack(`Feed Collections Track ${Date.now()}`);
    const collectionA = await mkCollection(`Feed Collection A ${Date.now()}`);
    const collectionB = await mkCollection(`Feed Collection B ${Date.now()}`);
    await db.insert(collectionTracks).values([
      { collectionId: collectionA, trackId },
      { collectionId: collectionB, trackId },
    ]);

    const localFilepath = `/mix/feed-collections-${Date.now()}.als`;
    const session = await mkSession({
      name: `Feed Collections Session ${Date.now()}`,
      localFilepath,
      trackId,
    });
    await observe(localFilepath, Date.UTC(2026, 5, 12, 10, 0, 0));

    const res = await request(
      "viewer",
      `/projects/${suite.projectId}/saves?collectionId=${collectionA}`
    );
    expect(res.status).toBe(200);
    const rows = (await res.json()) as { sessionId: number }[];
    expect(rows.filter((r) => r.sessionId === session.id)).toHaveLength(1);

    await expectAccess("GET", `/projects/${suite.projectId}/saves`, {
      viewer: 200,
    });
  });
});

describe("project today", () => {
  const today = setupSuite("Project today");
  const HOUR_MS = 60 * 60 * 1000;
  const ago = (ms: number) => new Date(Date.now() - ms);

  type Today = {
    renders: { trackId: number }[];
    saves: { sessionId: number }[];
    counts: { renders: number; renderedTracks: number; saves: number };
    quiet: { tracks: { id: number }[]; total: number };
    unassignedSets: {
      sessions: { id: number; name: string; saveCount: number }[];
      total: number;
    };
    missingSamples: number;
    hasSets: boolean;
  };

  async function readToday(caller: "viewer" | "owner" = "viewer") {
    const res = await today.request(
      caller,
      `/projects/${today.projectId}/today`
    );
    expect(res.status).toBe(200);
    return (await res.json()) as Today;
  }

  /** A track with a render linked `linkedAgo` ms ago, backdated on the row. */
  async function trackWithRender(title: string, linkedAgo: number) {
    const trackId = await today.mkTrack(title);
    await today.mkPrimaryAudioWithLoudness(trackId, -14);
    await db
      .update(trackAudios)
      .set({ createdAt: ago(linkedAgo) })
      .where(eq(trackAudios.trackId, trackId));
    return trackId;
  }

  /** A session on `trackId` with one save made `savedAgo` ms ago. */
  async function sessionWithSave(trackId: number, savedAgo: number) {
    const session = await today.mkSession({ trackId });
    await db
      .update(sessions)
      .set({ trackId })
      .where(eq(sessions.id, session.id));
    await db.insert(saves).values({
      sessionId: session.id,
      projectId: today.projectId,
      fileUpdatedAt: ago(savedAgo),
      source: "scan",
    });
    return session.id;
  }

  /** Every test reads the project's slices whole, so it starts empty. */
  beforeEach(async () => {
    await db.delete(sessions).where(eq(sessions.projectId, today.projectId));
    await db.delete(tracks).where(eq(tracks.projectId, today.projectId));
  });

  it("gates access by membership and returns empty slices for an empty project", async () => {
    today.requireProject();
    await today.expectAccess("GET", `/projects/${today.projectId}/today`, {
      viewer: 200,
    });
    expect(await readToday("viewer")).toMatchObject({
      sinceLastVisit: false,
      renders: [],
      saves: [],
      comments: [],
      counts: { renders: 0, renderedTracks: 0, saves: 0, comments: 0 },
      recentWork: [],
      lastSave: null,
      quiet: { tracks: [], total: 0 },
      unassignedSets: { sessions: [], total: 0 },
      missingSamples: 0,
      hasSets: false,
    });
    await today.mkSession({ trackId: await today.mkTrack("Holds a set") });
    expect((await readToday()).hasSets).toBe(true);
  });

  it("lists unassigned undismissed DAW sets newest-saved first, capped at 5 with total", async () => {
    today.requireProject();
    const trackId = await today.mkTrack("Assigned Track");
    await today.mkSession({ trackId, name: "Assigned Set" });
    const dismissed = await today.mkSession({ name: "Dismissed Set" });
    await db
      .update(sessions)
      .set({ inboxDismissedAt: new Date() })
      .where(eq(sessions.id, dismissed.id));

    const createdIds: number[] = [];
    for (let i = 0; i < 6; i++) {
      const s = await today.mkSession({ name: `Inbox ${i}` });
      createdIds.push(s.id);
      await db.insert(saves).values({
        sessionId: s.id,
        projectId: today.projectId,
        fileUpdatedAt: ago((6 - i) * HOUR_MS),
        source: "scan",
      });
    }

    const body = await readToday("owner");
    expect(body.unassignedSets.total).toBe(6);
    expect(body.unassignedSets.sessions).toHaveLength(5);
    expect(body.unassignedSets.sessions.map((s) => s.id)).toEqual(
      createdIds.slice(1).reverse()
    );
    expect(body.unassignedSets.sessions[0]?.saveCount).toBe(1);
  });

  it("filters renders, saves, and quiet tracks by recency and excludes archived tracks", async () => {
    today.requireProject();
    const pastWeek = 8 * 24 * HOUR_MS;
    const freshRender = await trackWithRender("Fresh render", 0);
    await trackWithRender("Stale render", pastWeek);
    const freshSaveSession = await sessionWithSave(freshRender, 0);
    const staleTrack = await today.mkTrack("Stale save");
    await sessionWithSave(staleTrack, pastWeek);

    const archivedTrack = await trackWithRender("Archived", HOUR_MS);
    await sessionWithSave(archivedTrack, HOUR_MS);
    await db
      .update(tracks)
      .set({ archivedAt: new Date() })
      .where(eq(tracks.id, archivedTrack));

    const old = await today.mkTrack("Gone quiet");
    await db
      .update(tracks)
      .set({ updatedAt: ago(31 * 24 * HOUR_MS) })
      .where(eq(tracks.id, old));

    const body = await readToday("viewer");
    expect(await readToday("owner")).toMatchObject({
      counts: body.counts,
      quiet: body.quiet,
    });
    expect(body.renders.map((r) => r.trackId)).toEqual([freshRender]);
    expect(body.saves.map((s) => s.sessionId)).toEqual([freshSaveSession]);
    expect(body.quiet.tracks.map((t) => t.id)).toEqual([old]);
    expect(body.quiet.total).toBe(1);
  });

  it("enforces slice caps and reads windows from project policy", async () => {
    today.requireProject();

    // Policy windows: custom todayNewHours / quietAfterDays, and 0 disables quiet.
    const older = await trackWithRender("Two days ago", 47 * HOUR_MS);
    expect((await readToday()).renders.some((r) => r.trackId === older)).toBe(
      true
    );
    const custom = await withProjectPolicyForTest(
      today.projectId,
      { conventions: { todayNewHours: 24, quietAfterDays: 0 } },
      () => readToday()
    );
    expect(custom.renders.some((r) => r.trackId === older)).toBe(false);
    expect(custom.quiet).toEqual({ tracks: [], total: 0 });

    const capCount =
      Math.max(TODAY_RENDER_LIMIT, TODAY_SAVE_LIMIT, QUIET_LIMIT) + 2;
    const quietIds: number[] = [];
    for (let i = 0; i < capCount; i++) {
      const trackId = await trackWithRender(`Capped ${i}`, HOUR_MS);
      await sessionWithSave(trackId, HOUR_MS);
      quietIds.push(await today.mkTrack(`Quiet ${i}`));
    }
    await db
      .update(tracks)
      .set({ updatedAt: ago(60 * 24 * HOUR_MS) })
      .where(inArray(tracks.id, quietIds));

    const capped = await readToday();
    expect(capped.renders).toHaveLength(TODAY_RENDER_LIMIT);
    expect(capped.saves).toHaveLength(TODAY_SAVE_LIMIT);
    expect(capped.counts).toMatchObject({
      renders: capCount + 1,
      renderedTracks: capCount + 1,
      saves: capCount,
    });
    expect(capped.quiet.tracks).toHaveLength(QUIET_LIMIT);
    expect(capped.quiet.total).toBe(capCount);
  });
});

describe("project jobs", () => {
  const MINUTE_AGO = () => new Date(Date.now() - 60_000);

  type ListedJob = {
    id: number;
    status: string;
    label: string;
    subjectLabel: string | null;
  };

  /**
   * One row of each status, with done and cancelled both fresh and stale.
   * Earlier tests in the file queue jobs of their own, so reads are compared
   * on these rows only.
   */
  async function seedJobs() {
    const asset = await uploadAsset(`jobs-${Date.now()}.wav`);
    const row = (values: Partial<typeof jobs.$inferInsert>) => ({
      projectId: suite.projectId,
      kind: "convert" as const,
      subjectId: asset.id,
      ...values,
    });
    const [
      queued,
      running,
      failed,
      freshDone,
      staleDone,
      freshCancel,
      staleCancel,
    ] = await db
      .insert(jobs)
      .values([
        row({ status: "queued" }),
        row({ status: "running", startedAt: new Date() }),
        row({ status: "failed", finishedAt: MINUTE_AGO() }),
        row({ status: "done", finishedAt: new Date() }),
        row({ status: "done", finishedAt: MINUTE_AGO() }),
        row({ status: "cancelled", finishedAt: new Date() }),
        row({ status: "cancelled", finishedAt: MINUTE_AGO() }),
      ])
      .returning({ id: jobs.id });

    const ids = {
      queued: queued!.id,
      running: running!.id,
      failed: failed!.id,
      freshDone: freshDone!.id,
      staleDone: staleDone!.id,
      freshCancel: freshCancel!.id,
      staleCancel: staleCancel!.id,
    };
    return {
      asset,
      ids,
      cleanUp: () =>
        db.delete(jobs).where(inArray(jobs.id, Object.values(ids))),
    };
  }

  it("collapses active, failed and recently finished jobs into one read", async () => {
    requireProject();
    const { asset, ids, cleanUp } = await seedJobs();

    try {
      const res = await request(
        "viewer",
        `/projects/${suite.projectId}/jobs?status=queued,running,failed,done,cancelled&recentMs=10000`
      );
      expect(res.status).toBe(200);

      const seeded = new Set(Object.values(ids));
      const listed = ((await res.json()) as ListedJob[]).filter((job) =>
        seeded.has(job.id)
      );
      expect(listed.map((job) => job.id)).toEqual([
        ids.freshCancel,
        ids.freshDone,
        ids.failed,
        ids.running,
        ids.queued,
      ]);
      for (const job of listed) {
        expect(job.label).toBe("Converting");
        expect(job.subjectLabel).toBe(asset.name);
      }
    } finally {
      await cleanUp();
    }
  });

  it("still narrows to a single status, and refuses an unknown one", async () => {
    requireProject();
    const { ids, cleanUp } = await seedJobs();

    try {
      const failed = await request(
        "viewer",
        `/projects/${suite.projectId}/jobs?status=failed`
      );
      expect(failed.status).toBe(200);
      const listed = (await failed.json()) as ListedJob[];
      expect(listed.every((job) => job.status === "failed")).toBe(true);
      expect(listed.map((job) => job.id)).toContain(ids.failed);

      const unknown = await request(
        "viewer",
        `/projects/${suite.projectId}/jobs?status=queued,paused`
      );
      expect(unknown.status).toBe(400);
    } finally {
      await cleanUp();
    }
  });
  it("opens the event stream with a snapshot and follows it with job events", async () => {
    requireProject();
    const { ids, cleanUp } = await seedJobs();
    const connection = new AbortController();

    try {
      const res = await request(
        "viewer",
        `/projects/${suite.projectId}/jobs/events`,
        { signal: connection.signal }
      );
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toContain("text/event-stream");
      // Next's rewrite gzips whatever it may transform, and a gzip stream holds
      // events back until its buffer fills.
      expect(res.headers.get("cache-control")).toContain("no-transform");
      const events = sseReader(res.body!);

      const snapshot = await events.next();
      expect(snapshot.event).toBe("snapshot");
      const seeded = new Set(Object.values(ids));
      expect(
        (JSON.parse(snapshot.data) as ListedJob[])
          .filter((job) => seeded.has(job.id))
          .map((job) => job.id)
      ).toEqual([
        ids.freshCancel,
        ids.freshDone,
        ids.failed,
        ids.running,
        ids.queued,
      ]);

      publishJob({ ...(await getJob(ids.running)), percent: 42 });

      const change = await events.next();
      expect(change.event).toBe("job");
      expect(change.id).toBe(String(ids.running));
      expect(JSON.parse(change.data)).toMatchObject({
        id: ids.running,
        percent: 42,
        label: "Converting",
      });
    } finally {
      connection.abort();
      await cleanUp();
    }

    await waitFor(() => expect(projectListenerCount(suite.projectId)).toBe(0));
  });

  it(
    "writes to a quiet event stream before the server's idle timeout closes it",
    async () => {
      requireProject();
      const connection = new AbortController();

      try {
        const res = await request(
          "viewer",
          `/projects/${suite.projectId}/jobs/events`,
          { signal: connection.signal }
        );
        const events = sseReader(res.body!);
        expect((await events.next()).event).toBe("snapshot");

        // Jobs queued by earlier tests may still report; only a ping shows the
        // stream writes when nothing changes.
        const deadline = Date.now() + IDLE_TIMEOUT_SECONDS * 1000;
        let event = await events.next(deadline - Date.now());
        while (event.event !== "ping") {
          event = await events.next(deadline - Date.now());
        }
      } finally {
        connection.abort();
      }

      await waitFor(() =>
        expect(projectListenerCount(suite.projectId)).toBe(0)
      );
    },
    IDLE_TIMEOUT_SECONDS * 1000 + 5_000
  );

  it("keeps the event stream to the project's members", async () => {
    requireProject();
    await expectAccess("GET", `/projects/${suite.projectId}/jobs/events`, {});
  });
});
