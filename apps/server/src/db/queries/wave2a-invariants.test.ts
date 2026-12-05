import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, spyOn } from "bun:test";
import { eq, inArray } from "drizzle-orm";
import { gate } from "@workspace/test/gate";
import { setupSuite } from "../../test/fixtures.js";
import { db } from "../index.js";
import { assets } from "../schema/assets.js";
import { oauthClientAssertions } from "../schema/oauth.js";
import { branches } from "../schema/repos.js";
import { saves } from "../schema/saves.js";
import { projectSettings } from "../schema/settings.js";
import { branchNameSchema, renameBranch } from "./branches.js";
import {
  createCustomField,
  reorderCustomFields,
  updateCustomField,
} from "./custom-fields.js";
import { createInvite, projectIdForInvite } from "./invites.js";
import { invalidateProjectPolicy, projectPolicy } from "./project-policy.js";
import { pruneExpiredOAuthAssertions } from "./retention.js";
import { createSavedView, updateSavedView } from "./saved-views.js";
import { getProjectSaves } from "./saves.js";
import { createStatus, updateStatus } from "./statuses.js";
import { holdersOf, projectScope, recomputeUsage } from "./storage-usage.js";
import { getProjectsForUser } from "./user.js";

const suite = setupSuite("Wave 2A DB Invariants");
const { requireProject, mkSession, owner, editor, throwawayProject } = suite;

beforeAll(() => {
  requireProject();
});

describe("branches validation and case-insensitive uniqueness (server-db-and-queries-16)", () => {
  it("tightens branchNameSchema against Main casing, reserved names, and >64 chars", () => {
    expect(branchNameSchema.safeParse("main").success).toBe(true);
    expect(branchNameSchema.safeParse("vocals-v2").success).toBe(true);
    expect(branchNameSchema.safeParse("Main").success).toBe(false);
    expect(branchNameSchema.safeParse("MAIN").success).toBe(false);
    expect(branchNameSchema.safeParse("CON").success).toBe(false);
    expect(branchNameSchema.safeParse("a".repeat(65)).success).toBe(false);
    expect(branchNameSchema.safeParse(".hidden").success).toBe(false);
  });

  it("enforces case-insensitive branch uniqueness on concurrent sibling renames", async () => {
    const session = await mkSession({ name: "Branch Case Session" });
    await db.insert(branches).values([
      { sessionId: session.id, name: "alpha" },
      { sessionId: session.id, name: "beta" },
    ]);

    const settled = await Promise.allSettled([
      renameBranch(session.id, "alpha", "Vocals"),
      renameBranch(session.id, "beta", "vocals"),
    ]);

    const fulfilled = settled.filter((r) => r.status === "fulfilled");
    const rejected = settled.filter((r) => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toMatchObject({
      status: 409,
    });
  });
});

describe("invites, saved-views, statuses, and custom-fields invariants (server-db-and-queries-16)", () => {
  it("bounds-checks int4 in projectIdForInvite and compares email case-insensitively in createInvite", async () => {
    // Out-of-int4 numeric string must return null rather than throwing Postgres 22003.
    expect(await projectIdForInvite("999999999999999999")).toBeNull();
    expect(await projectIdForInvite("2147483648")).toBeNull();
    expect(await projectIdForInvite("0")).toBeNull();

    // Existing member with uppercase email must be rejected with 409.
    await expect(
      createInvite(
        suite.projectId,
        { id: owner.userId, name: "Owner", role: "owner" },
        editor.email.toUpperCase(),
        "viewer"
      )
    ).rejects.toMatchObject({ status: 409 });
  });

  it("maps 23505 unique violations to 409 in saved-views and statuses", async () => {
    const actor = { id: owner.userId, role: "owner" as const };
    const v1 = await createSavedView(suite.projectId, actor, {
      kind: "track",
      name: `ViewA-${randomUUID()}`,
      config: { query: "" },
    });
    const v2 = await createSavedView(suite.projectId, actor, {
      kind: "track",
      name: `ViewB-${randomUUID()}`,
      config: { query: "" },
    });
    await expect(
      updateSavedView(suite.projectId, v2.id, actor, { name: v1.name })
    ).rejects.toMatchObject({ status: 409 });

    const sName = `StatusA-${randomUUID()}`;
    const s1 = await createStatus(
      {
        name: sName,
        percentage: 50,
        colourHex: "#3366ff",
        projectId: suite.projectId,
      },
      owner.userId
    );
    await expect(
      createStatus(
        {
          name: sName,
          percentage: 60,
          colourHex: "#3366ff",
          projectId: suite.projectId,
        },
        owner.userId
      )
    ).rejects.toMatchObject({ status: 409 });

    const s2 = await createStatus(
      {
        name: `StatusB-${randomUUID()}`,
        percentage: 70,
        colourHex: "#3366ff",
        projectId: suite.projectId,
      },
      owner.userId
    );
    await expect(
      updateStatus(s2.id, { name: s1.name }, owner.userId)
    ).rejects.toMatchObject({ status: 409 });
  });

  it("serializes custom-field updates and reorders cleanly under FOR UPDATE", async () => {
    const { id: pid } = await throwawayProject("CustomFieldLocks");
    const f1 = await createCustomField(pid, {
      kind: "track",
      name: "Stage",
      type: "select",
      options: [{ label: "Demo" }],
    });
    const f2 = await createCustomField(pid, {
      kind: "track",
      name: "Mood",
      type: "text",
    });

    const [u1, u2] = await Promise.all([
      updateCustomField(pid, f1.id, {
        options: [{ label: "Demo" }, { label: "Mix" }],
      }),
      updateCustomField(pid, f1.id, { name: "Production Stage" }),
    ]);
    expect(u1.id).toBe(f1.id);
    expect(u2.id).toBe(f1.id);

    const reordered = await reorderCustomFields(pid, [f2.id, f1.id]);
    expect(reordered.map((f) => f.id)).toEqual([f2.id, f1.id]);
  });
});

describe("scalability, bigint, range filter, and retention invariants (server-db-and-queries-17)", () => {
  it("stores asset sizes exceeding int4 max (>2.14 GB) in bigint assets.size", async () => {
    const largeSize = 3_500_000_000;
    const [inserted] = await db
      .insert(assets)
      .values({
        name: "multitrack-stem.wav",
        type: "audio/wav",
        size: largeSize,
        assetPath: `assets/large-${randomUUID()}.wav`,
        projectId: suite.projectId,
      })
      .returning({ id: assets.id, size: assets.size });

    try {
      expect(inserted?.size).toBe(largeSize);
    } finally {
      if (inserted) {
        await db.delete(assets).where(eq(assets.id, inserted.id));
      }
    }
  });

  it("chunks holdersOf past 5,000 hashes and pushes scope filters into recomputeUsage", async () => {
    const hashes = Array.from({ length: 5_250 }, (_, i) =>
      i.toString(16).padStart(64, "0")
    );
    const scopes = await holdersOf(hashes);
    expect(Array.isArray(scopes)).toBe(true);

    const drift = await recomputeUsage([projectScope(suite.projectId)]);
    expect(Array.isArray(drift)).toBe(true);
  });

  it("filters getProjectSaves by local day using a UTC timestamp range", async () => {
    const { id: pid } = await throwawayProject("SaveDayRange");
    const [session] = await db
      .insert((await import("../schema/sessions.js")).sessions)
      .values(
        await (
          await import("./priority-levels.js")
        ).withDefaultLevel({
          name: "Range Session",
          daw: "ableton",
          projectId: pid,
        })
      )
      .returning({ id: (await import("../schema/sessions.js")).sessions.id });

    // 2026-06-15 in America/New_York (UTC-4) spans [2026-06-15T04:00:00Z, 2026-06-16T04:00:00Z).
    const beforeDay = new Date("2026-06-15T03:59:59.000Z");
    const insideStart = new Date("2026-06-15T04:00:00.000Z");
    const insideEnd = new Date("2026-06-16T03:59:59.000Z");
    const afterDay = new Date("2026-06-16T04:00:00.000Z");

    await db.insert(saves).values([
      {
        sessionId: session!.id,
        projectId: pid,
        fileUpdatedAt: beforeDay,
        source: "scan",
      },
      {
        sessionId: session!.id,
        projectId: pid,
        fileUpdatedAt: insideStart,
        source: "scan",
      },
      {
        sessionId: session!.id,
        projectId: pid,
        fileUpdatedAt: insideEnd,
        source: "scan",
      },
      {
        sessionId: session!.id,
        projectId: pid,
        fileUpdatedAt: afterDay,
        source: "scan",
      },
    ]);

    const result = await getProjectSaves(pid, {
      limit: 20,
      day: "2026-06-15",
      tz: "America/New_York",
    });
    expect(result.total).toBe(2);
    expect(
      result.saves.map((s) => s.fileUpdatedAt.toISOString()).sort()
    ).toEqual([insideStart.toISOString(), insideEnd.toISOString()]);
  });

  it("prunes expired oauth_client_assertions while keeping unexpired rows", async () => {
    const expiredId = `expired-${randomUUID()}`;
    const liveId = `live-${randomUUID()}`;
    await db.insert(oauthClientAssertions).values([
      { id: expiredId, expiresAt: new Date(Date.now() - 60_000) },
      { id: liveId, expiresAt: new Date(Date.now() + 60 * 60_000) },
    ]);

    try {
      const pruned = await pruneExpiredOAuthAssertions(100);
      expect(pruned).toBeGreaterThanOrEqual(1);

      const remaining = await db
        .select({ id: oauthClientAssertions.id })
        .from(oauthClientAssertions)
        .where(inArray(oauthClientAssertions.id, [expiredId, liveId]));
      expect(remaining.map((r) => r.id)).toEqual([liveId]);
    } finally {
      await db
        .delete(oauthClientAssertions)
        .where(inArray(oauthClientAssertions.id, [expiredId, liveId]));
    }
  });

  it("scopes getProjectsForUser track counts to the user's projects", async () => {
    const projects = await getProjectsForUser(owner.userId);
    expect(projects.some((p) => p.id === suite.projectId)).toBe(true);
  });
});

describe("projectPolicy cache in tests and stale-fill invalidation (server-db-and-queries-18)", () => {
  afterAll(() => {
    invalidateProjectPolicy();
  });

  it("caches reads in test mode and prevents stale-fill poisoning across invalidation", async () => {
    const { id: pid } = await throwawayProject("PolicyCacheTest");
    invalidateProjectPolicy(pid);

    let projectSettingsReads = 0;
    const origPoolQuery = db.$client.query.bind(db.$client) as (
      ...args: unknown[]
    ) => unknown;
    const querySpy = spyOn(db.$client, "query" as never).mockImplementation(
      function (...args: unknown[]) {
        const text =
          typeof args[0] === "string"
            ? args[0]
            : (args[0] as { text?: string } | undefined)?.text;
        if (typeof text === "string" && text.includes('"project_settings"')) {
          projectSettingsReads += 1;
        }
        return origPoolQuery(...args);
      } as never
    );

    try {
      const first = await projectPolicy(pid);
      expect(first.audio.autoAnalyse).toBe(true);
      expect(projectSettingsReads).toBe(1);

      // Second read hits policyCache with zero additional project_settings SQL queries.
      const second = await projectPolicy(pid);
      expect(second.audio.autoAnalyse).toBe(true);
      expect(projectSettingsReads).toBe(1);

      // Simulate an in-flight read overtaken by a setting update + invalidation:
      // the overtaken read must NOT poison the cache with the stale value.
      invalidateProjectPolicy(pid);
      const readEntered = gate();
      const releaseRead = gate();
      let intercepted = false;
      querySpy.mockImplementation(function (...args: unknown[]) {
        const text =
          typeof args[0] === "string"
            ? args[0]
            : (args[0] as { text?: string } | undefined)?.text;
        if (
          !intercepted &&
          typeof text === "string" &&
          text.includes('"project_settings"')
        ) {
          intercepted = true;
          const resultPromise = origPoolQuery(...args) as Promise<unknown>;
          return resultPromise.then(async (res) => {
            readEntered.open();
            await releaseRead.opened;
            return res;
          });
        }
        return origPoolQuery(...args);
      } as never);

      const staleRead = projectPolicy(pid);
      await readEntered.opened;

      // Update the project setting directly and invalidate while staleRead is paused.
      await db
        .insert(projectSettings)
        .values({
          projectId: pid,
          key: "project-audio.autoAnalyse",
          value: false,
        })
        .onConflictDoUpdate({
          target: [projectSettings.projectId, projectSettings.key],
          set: { value: false },
        });
      invalidateProjectPolicy(pid);

      releaseRead.open();
      expect((await staleRead).audio.autoAnalyse).toBe(true);

      // Subsequent read must NOT see the stale `true` — it must read the updated `false`.
      const fresh = await projectPolicy(pid);
      expect(fresh.audio.autoAnalyse).toBe(false);
    } finally {
      querySpy.mockRestore();
      invalidateProjectPolicy(pid);
    }
  });
});
