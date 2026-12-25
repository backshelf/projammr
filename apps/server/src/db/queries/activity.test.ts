import { afterAll, beforeAll, describe, expect, it, spyOn } from "bun:test";
import { and, eq } from "drizzle-orm";
import pg from "pg";
import { SESSION_ACTIVITY_IGNORED_FIELDS } from "../../entities/session/queries.js";
import { setBindParamLimitForTest } from "../../lib/chunk.js";
import { db } from "../index.js";
import { activity } from "../schema/activity.js";
import { users } from "../schema/auth.js";
import { projects } from "../schema/projects.js";
import {
  ActivityCollector,
  diffFields,
  recordActivityBatch,
  recordActivityDiffs,
} from "./activity.js";

const sqlTextOf = ([first]: unknown[]): string =>
  typeof first === "string"
    ? first
    : String((first as { text?: unknown } | undefined)?.text ?? "");

const countActivityInserts = (calls: unknown[][]): number =>
  calls.filter((args) => /insert\s+into\s+"activity"/i.test(sqlTextOf(args)))
    .length;

describe("diffFields", () => {
  it("reports changed, filled, cleared, and moved jsonb fields while ignoring equal values, timestamps, id, and absent keys", () => {
    const sameLinks = [{ name: "Drive", url: "https://drive.test" }];
    const nextLinks = [{ name: "Drive", url: "https://drive.test/v2" }];

    expect(
      diffFields(
        {
          id: 1,
          createdAt: "2026-01-01",
          updatedAt: "2026-01-01",
          title: "Before",
          artists: ["A"],
          bpm: "120",
          untouched: "gone-from-after",
          links: sameLinks,
        },
        {
          id: 2,
          createdAt: "2026-02-02",
          updatedAt: "2026-02-02",
          title: "After",
          artists: ["A"],
          bpm: null,
          key: "C",
          links: nextLinks,
        }
      )
    ).toEqual({
      title: { from: "Before", to: "After" },
      bpm: { from: "120", to: null },
      key: { from: null, to: "C" },
      links: { from: sameLinks, to: nextLinks },
    });

    expect(diffFields({ links: sameLinks }, { links: [...sameLinks] })).toEqual(
      {}
    );
  });

  it("ignores generated notesText and session machine-written fields", () => {
    // `notesText` derives from `notes`, and recording it would leak the note body.
    expect(
      diffFields(
        { title: "Before", notes: [{ type: "paragraph" }], notesText: "old" },
        { title: "After", notes: [{ type: "paragraph" }], notesText: "new" }
      )
    ).toEqual({ title: { from: "Before", to: "After" } });

    expect(
      diffFields(
        {
          tempo: 120,
          fingerprint: "1024:abc",
          localFileUpdatedAt: "2026-01-01T00:00:00.000Z",
        },
        {
          tempo: 128,
          fingerprint: "1024:def",
          localFileUpdatedAt: "2026-01-02T00:00:00.000Z",
        },
        SESSION_ACTIVITY_IGNORED_FIELDS
      )
    ).toEqual({ tempo: { from: 120, to: 128 } });

    expect(
      diffFields(
        {
          fingerprint: "1024:abc",
          localFileUpdatedAt: "2026-01-01T00:00:00.000Z",
        },
        {
          fingerprint: "1024:def",
          localFileUpdatedAt: "2026-01-02T00:00:00.000Z",
        },
        SESSION_ACTIVITY_IGNORED_FIELDS
      )
    ).toEqual({});
  });
});

describe("chunked activity writes and ActivityCollector", () => {
  let projectId: number;
  let userId: string;

  beforeAll(async () => {
    userId = `acttest-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    await db.insert(users).values({
      id: userId,
      name: "Activity Test User",
      email: `${userId}@example.com`,
    });
    const [project] = await db
      .insert(projects)
      .values({ name: `Activity Chunk Test ${userId}` })
      .returning({ id: projects.id });
    projectId = project!.id;
  });

  afterAll(async () => {
    if (projectId != null) {
      await db.delete(projects).where(eq(projects.id, projectId));
    }
    if (userId) {
      await db.delete(users).where(eq(users.id, userId));
    }
  });

  it("splits recordActivityDiffs across bind-parameter chunks, drops no-ops, and writes every changed row", async () => {
    setBindParamLimitForTest(14); // 7 params/row => 2 rows per chunk
    const querySpy = spyOn(pg.Client.prototype, "query");
    try {
      await recordActivityDiffs([
        ...Array.from({ length: 5 }, (_, i) => ({
          projectId,
          entityType: "track" as const,
          entityId: 1000 + i,
          userId,
          before: { title: `Old ${i}` },
          after: { title: `New ${i}` },
        })),
        {
          projectId,
          entityType: "track" as const,
          entityId: 1999,
          userId,
          before: { title: "Unchanged" },
          after: { title: "Unchanged" },
        },
      ]);
      // 5 changed rows at 2 rows/chunk => 3 INSERT statements.
      expect(countActivityInserts(querySpy.mock.calls)).toBe(3);
    } finally {
      querySpy.mockRestore();
      setBindParamLimitForTest(undefined);
    }

    const rows = await db
      .select()
      .from(activity)
      .where(
        and(eq(activity.projectId, projectId), eq(activity.action, "updated"))
      );
    expect(rows).toHaveLength(5);
    expect(rows.map((r) => r.entityId).sort((a, b) => a - b)).toEqual([
      1000, 1001, 1002, 1003, 1004,
    ]);
    for (const row of rows) {
      const idx = row.entityId - 1000;
      expect(row.changes).toEqual({
        title: { from: `Old ${idx}`, to: `New ${idx}` },
      });
    }
  });

  it("splits recordActivityBatch across bind-parameter chunks and writes every row", async () => {
    setBindParamLimitForTest(5); // Math.max(1, Math.floor(5 / 7)) => 1 row per chunk
    const querySpy = spyOn(pg.Client.prototype, "query");
    try {
      await recordActivityBatch(
        Array.from({ length: 4 }, (_, i) => ({
          projectId,
          entityType: "track" as const,
          entityId: 2000 + i,
          userId,
          action: "deleted" as const,
        }))
      );
      expect(countActivityInserts(querySpy.mock.calls)).toBe(4);
    } finally {
      querySpy.mockRestore();
      setBindParamLimitForTest(undefined);
    }

    const rows = await db
      .select()
      .from(activity)
      .where(
        and(eq(activity.projectId, projectId), eq(activity.action, "deleted"))
      );
    expect(rows).toHaveLength(4);
    expect(rows.map((r) => r.entityId).sort((a, b) => a - b)).toEqual([
      2000, 2001, 2002, 2003,
    ]);
  });

  it("swallows database errors in recordActivityDiffs and recordActivityBatch", async () => {
    await expect(
      recordActivityDiffs([
        {
          projectId: -999_999,
          entityType: "track",
          entityId: 1,
          userId,
          before: { title: "A" },
          after: { title: "B" },
        },
      ])
    ).resolves.toBeUndefined();

    await expect(
      recordActivityBatch([
        {
          projectId: -999_999,
          entityType: "track",
          entityId: 1,
          userId,
          action: "deleted",
        },
      ])
    ).resolves.toBeUndefined();
  });

  it("buffers diffs, batch entries, and callbacks in ActivityCollector until flush", async () => {
    const collector = new ActivityCollector();
    const order: string[] = [];

    collector.addDiff({
      projectId,
      entityType: "collection",
      entityId: 3001,
      userId,
      before: { title: "C1" },
      after: { title: "C1-new" },
    });
    collector.addDiffs([
      {
        projectId,
        entityType: "collection",
        entityId: 3002,
        userId,
        before: { title: "C2" },
        after: { title: "C2-new" },
      },
    ]);
    collector.addBatch({
      projectId,
      entityType: "collection",
      entityId: 3003,
      userId,
      action: "archived",
    });
    collector.addCallback(async () => {
      order.push("cb1");
    });

    const beforeFlush = await db
      .select()
      .from(activity)
      .where(
        and(
          eq(activity.projectId, projectId),
          eq(activity.entityType, "collection")
        )
      );
    expect(beforeFlush).toHaveLength(0);

    const querySpy = spyOn(pg.Client.prototype, "query");
    try {
      await collector.flush();
      // One insert for the 2 diffs + one insert for the 1 batch entry.
      expect(countActivityInserts(querySpy.mock.calls)).toBe(2);
    } finally {
      querySpy.mockRestore();
    }

    expect(order).toEqual(["cb1"]);
    const afterFlush = await db
      .select()
      .from(activity)
      .where(
        and(
          eq(activity.projectId, projectId),
          eq(activity.entityType, "collection")
        )
      );
    expect(afterFlush).toHaveLength(3);
  });
});
