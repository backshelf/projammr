import { afterAll, beforeAll, describe, expect, it, spyOn } from "bun:test";
import { eq } from "drizzle-orm";
import { db } from "../index.js";
import { collections, collectionTracks } from "../schema/collections.js";
import { customFields, customFieldValues } from "../schema/custom-fields.js";
import { entityLabels, labels } from "../schema/labels.js";
import { priorityLevels } from "../schema/priority-levels.js";
import { projects } from "../schema/projects.js";
import { sessions } from "../schema/sessions.js";
import { statuses } from "../schema/statuses.js";
import { tracks } from "../schema/tracks.js";
import { fieldListing } from "./custom-fields.js";
import { PAGINATION_QUERY_CONCURRENCY } from "./pagination.js";
import { getCollectionsPage } from "../../entities/collection/queries.js";
import { getSessionsPage } from "../../entities/session/queries.js";
import {
  getTracksPage,
  trackQuerySchema,
} from "../../entities/track/queries.js";

function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function queryText(args: unknown[]): string {
  const first = args[0] as string | { text?: string } | undefined;
  return typeof first === "string" ? first : (first?.text ?? "");
}

describe("paginated listings concurrent facets and groups", () => {
  let projectId: number;

  beforeAll(async () => {
    const [project] = await db
      .insert(projects)
      .values({ name: `Pagination Concurrency ${Date.now()}` })
      .returning({ id: projects.id });
    projectId = project!.id;

    const insertedStatuses = await db
      .insert(statuses)
      .values([
        { projectId, name: "Idea", percentage: 20, colourHex: "#3b82f6" },
        { projectId, name: "Done", percentage: 100, colourHex: "#10b981" },
      ])
      .returning({ id: statuses.id });
    const [statusA, statusB] = insertedStatuses.map((s) => s.id);

    const insertedPriorities = await db
      .insert(priorityLevels)
      .values([
        { projectId, name: "Low", rank: 1, colour: "#64748b" },
        { projectId, name: "High", rank: 2, colour: "#f59e0b" },
      ])
      .returning({ id: priorityLevels.id });
    const [priorityA, priorityB] = insertedPriorities.map((p) => p.id);

    const [labelA, labelB] = (
      await db
        .insert(labels)
        .values([
          { projectId, name: "Synth", colourHex: "#6366f1" },
          { projectId, name: "Drums", colourHex: "#ec4899" },
        ])
        .returning({ id: labels.id })
    ).map((l) => l.id);

    const mkFields = async (kind: "track" | "collection") =>
      db
        .insert(customFields)
        .values(
          Array.from({ length: PAGINATION_QUERY_CONCURRENCY + 2 }, (_, i) => ({
            projectId,
            kind,
            name: `${kind} Select ${i + 1}`,
            type: "select" as const,
            rank: i,
            options: [
              { id: `opt_${i}_a`, label: "Alpha", color: "#3b82f6" },
              { id: `opt_${i}_b`, label: "Beta", color: "#10b981" },
            ],
          }))
        )
        .returning({ id: customFields.id });

    const trackFields = await mkFields("track");
    const collectionFields = await mkFields("collection");

    const insertedCollections = await db
      .insert(collections)
      .values([
        {
          projectId,
          title: "Album One",
          statusId: statusA!,
          priorityId: priorityA!,
        },
        {
          projectId,
          title: "Album Two",
          statusId: statusB!,
          priorityId: priorityB!,
        },
      ])
      .returning({ id: collections.id });
    const [colA, colB] = insertedCollections.map((c) => c.id);

    const insertedTracks = await db
      .insert(tracks)
      .values([
        {
          projectId,
          title: "Track One",
          artists: ["Artist A"],
          statusId: statusA!,
          priorityId: priorityA!,
          explicit: false,
        },
        {
          projectId,
          title: "Track Two",
          artists: ["Artist B"],
          statusId: statusB!,
          priorityId: priorityB!,
          explicit: true,
        },
      ])
      .returning({ id: tracks.id });
    const [trackA, trackB] = insertedTracks.map((t) => t.id);

    await db.insert(collectionTracks).values([
      { collectionId: colA!, trackId: trackA!, trackNumber: 1 },
      { collectionId: colB!, trackId: trackB!, trackNumber: 1 },
    ]);

    await db.insert(sessions).values([
      {
        projectId,
        name: "Session One",
        daw: "ableton",
        priorityId: priorityA!,
        trackId: trackA!,
      },
      {
        projectId,
        name: "Session Two",
        daw: "logic",
        priorityId: priorityB!,
        trackId: trackB!,
      },
    ]);

    await db.insert(entityLabels).values([
      { entityType: "track", entityId: trackA!, labelId: labelA! },
      { entityType: "track", entityId: trackB!, labelId: labelB! },
    ]);

    await db.insert(customFieldValues).values([
      ...trackFields.flatMap((field, i) => [
        { fieldId: field.id, trackId: trackA!, textValue: `opt_${i}_a` },
        { fieldId: field.id, trackId: trackB!, textValue: `opt_${i}_b` },
      ]),
      ...collectionFields.flatMap((field, i) => [
        { fieldId: field.id, collectionId: colA!, textValue: `opt_${i}_a` },
        { fieldId: field.id, collectionId: colB!, textValue: `opt_${i}_b` },
      ]),
    ]);
  });

  afterAll(async () => {
    await db.delete(projects).where(eq(projects.id, projectId));
  });

  it("starts session facet and group queries before hydratePage completes", async () => {
    const hydrateEntered = deferred<void>();
    const releaseHydrate = deferred<void>();
    const facetAndGroupSeen = deferred<void>();
    let sawFacet = false;
    let sawGroup = false;

    const pool = db.$client as unknown as {
      query: (...args: unknown[]) => unknown;
    };
    const origPoolQuery = pool.query;
    const origFindMany = db.query.sessions.findMany.bind(db.query.sessions);

    const findManySpy = spyOn(db.query.sessions, "findMany").mockImplementation(
      (async (...args: Parameters<typeof db.query.sessions.findMany>) => {
        hydrateEntered.resolve();
        await releaseHydrate.promise;
        return origFindMany(...args);
      }) as typeof db.query.sessions.findMany
    );

    pool.query = function (this: unknown, ...args: unknown[]) {
      const sqlText = queryText(args).toLowerCase();
      if (sqlText.includes('from "sessions"') && sqlText.includes("group by")) {
        // Group summary orders by the group column; facet counts do not order.
        if (sqlText.includes("order by")) {
          sawGroup = true;
        } else {
          sawFacet = true;
        }
        if (sawFacet && sawGroup) facetAndGroupSeen.resolve();
      }
      return origPoolQuery.apply(this, args);
    };

    try {
      const pagePromise = getSessionsPage(projectId, {
        page: 1,
        pageSize: 50,
        groupBy: "daw",
      });
      await Promise.all([hydrateEntered.promise, facetAndGroupSeen.promise]);
      expect(sawFacet).toBe(true);
      expect(sawGroup).toBe(true);
      releaseHydrate.resolve();

      const page = await pagePromise;
      expect(page.rowCount).toBe(2);
      expect(page.rows).toHaveLength(2);
      expect(page.facets.daw).toEqual({ ableton: 1, logic: 1 });
      expect(page.groups).toHaveLength(2);
    } finally {
      pool.query = origPoolQuery;
      findManySpy.mockRestore();
    }
  });

  it("starts collection built-in facets, custom field facets, and group summaries before hydratePage completes", async () => {
    const hydrateEntered = deferred<void>();
    const releaseHydrate = deferred<void>();
    const sideQueriesSeen = deferred<void>();
    let sawBuiltInFacet = false;
    let sawCustomFieldFacet = false;
    let sawGroup = false;

    const pool = db.$client as unknown as {
      query: (...args: unknown[]) => unknown;
    };
    const origPoolQuery = pool.query;
    const origFindMany = db.query.collections.findMany.bind(
      db.query.collections
    );

    const findManySpy = spyOn(
      db.query.collections,
      "findMany"
    ).mockImplementation((async (
      ...args: Parameters<typeof db.query.collections.findMany>
    ) => {
      hydrateEntered.resolve();
      await releaseHydrate.promise;
      return origFindMany(...args);
    }) as typeof db.query.collections.findMany);

    pool.query = function (this: unknown, ...args: unknown[]) {
      const sqlText = queryText(args).toLowerCase();
      if (sqlText.includes("cf_facet") && sqlText.includes("group by")) {
        sawCustomFieldFacet = true;
      } else if (
        sqlText.includes('from "collections"') &&
        sqlText.includes("group by")
      ) {
        if (sqlText.includes("order by")) {
          sawGroup = true;
        } else {
          sawBuiltInFacet = true;
        }
      }
      if (sawBuiltInFacet && sawCustomFieldFacet && sawGroup) {
        sideQueriesSeen.resolve();
      }
      return origPoolQuery.apply(this, args);
    };

    try {
      const pagePromise = getCollectionsPage(projectId, {
        page: 1,
        pageSize: 50,
        groupBy: "status",
      });
      await Promise.all([hydrateEntered.promise, sideQueriesSeen.promise]);
      expect(sawBuiltInFacet).toBe(true);
      expect(sawCustomFieldFacet).toBe(true);
      expect(sawGroup).toBe(true);
      releaseHydrate.resolve();

      const page = await pagePromise;
      expect(page.rowCount).toBe(2);
      expect(page.rows).toHaveLength(2);
      expect(page.groups).toHaveLength(2);
      expect(
        Object.keys(page.facets).filter((k) => k.startsWith("cf_"))
      ).toHaveLength(PAGINATION_QUERY_CONCURRENCY + 2);
    } finally {
      pool.query = origPoolQuery;
      findManySpy.mockRestore();
    }
  });

  it("starts track facets and expanded/standard group summaries before hydratePage completes", async () => {
    for (const groupBy of ["status", "label"] as const) {
      const hydrateEntered = deferred<void>();
      const releaseHydrate = deferred<void>();
      const sideQueriesSeen = deferred<void>();
      let sawBuiltInFacet = false;
      let sawCustomFieldFacet = false;
      let sawGroup = false;

      const pool = db.$client as unknown as {
        query: (...args: unknown[]) => unknown;
      };
      const origPoolQuery = pool.query;
      const origFindMany = db.query.tracks.findMany.bind(db.query.tracks);

      const findManySpy = spyOn(db.query.tracks, "findMany").mockImplementation(
        (async (...args: Parameters<typeof db.query.tracks.findMany>) => {
          hydrateEntered.resolve();
          await releaseHydrate.promise;
          return origFindMany(...args);
        }) as typeof db.query.tracks.findMany
      );

      pool.query = function (this: unknown, ...args: unknown[]) {
        const sqlText = queryText(args).toLowerCase();
        if (sqlText.includes("cf_facet") && sqlText.includes("group by")) {
          sawCustomFieldFacet = true;
        } else if (
          sqlText.includes("group by p.key, p.label") ||
          (sqlText.includes('from "tracks"') &&
            sqlText.includes("group by") &&
            sqlText.includes("order by"))
        ) {
          sawGroup = true;
        } else if (
          sqlText.includes('from "tracks"') &&
          sqlText.includes("group by")
        ) {
          sawBuiltInFacet = true;
        }
        if (sawBuiltInFacet && sawCustomFieldFacet && sawGroup) {
          sideQueriesSeen.resolve();
        }
        return origPoolQuery.apply(this, args);
      };

      try {
        const pagePromise = getTracksPage(
          projectId,
          trackQuerySchema.parse({
            page: 1,
            pageSize: 50,
            groupBy,
          })
        );
        await Promise.all([hydrateEntered.promise, sideQueriesSeen.promise]);
        expect(sawBuiltInFacet).toBe(true);
        expect(sawCustomFieldFacet).toBe(true);
        expect(sawGroup).toBe(true);
        releaseHydrate.resolve();

        const page = await pagePromise;
        expect(page.rowCount).toBe(2);
        expect(page.rows).toHaveLength(2);
        expect(page.groups).toHaveLength(2);
        expect(
          Object.keys(page.facets).filter((k) => k.startsWith("cf_"))
        ).toHaveLength(PAGINATION_QUERY_CONCURRENCY + 2);
      } finally {
        pool.query = origPoolQuery;
        findManySpy.mockRestore();
      }
    }
  });

  it("caps simultaneous custom field facet queries inside fields.facets", async () => {
    const fields = await fieldListing("track", projectId, {});
    const pool = db.$client as unknown as {
      query: (...args: unknown[]) => unknown;
    };
    const origPoolQuery = pool.query;
    let active = 0;
    let peak = 0;
    let total = 0;

    pool.query = function (this: unknown, ...args: unknown[]) {
      const sqlText = queryText(args).toLowerCase();
      if (!sqlText.includes("cf_facet")) {
        return origPoolQuery.apply(this, args);
      }
      total += 1;
      active += 1;
      peak = Math.max(peak, active);
      const done = () => {
        active -= 1;
      };
      const res = origPoolQuery.apply(this, args);
      if (res && typeof (res as Promise<unknown>).then === "function") {
        (res as Promise<unknown>).then(done, done);
      } else {
        done();
      }
      return res;
    };

    try {
      const facets = await fields.facets(undefined);
      expect(total).toBe(PAGINATION_QUERY_CONCURRENCY + 2);
      expect(peak).toBeLessThanOrEqual(PAGINATION_QUERY_CONCURRENCY);
      expect(Object.keys(facets)).toHaveLength(
        PAGINATION_QUERY_CONCURRENCY + 2
      );
    } finally {
      pool.query = origPoolQuery;
    }
  });

  it("settles in-flight side queries without unhandled rejections when hydratePage fails", async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      unhandled.push(reason);
    };
    process.on("unhandledRejection", onUnhandled);

    const pool = db.$client as unknown as {
      query: (...args: unknown[]) => unknown;
    };
    const origPoolQuery = pool.query;
    let pendingSideQueries = 0;
    let failedOneSideQuery = false;

    const findManySpy = spyOn(db.query.sessions, "findMany").mockImplementation(
      (async () => {
        throw new Error("hydrate failed");
      }) as unknown as typeof db.query.sessions.findMany
    );

    pool.query = function (this: unknown, ...args: unknown[]) {
      const sqlText = queryText(args).toLowerCase();
      if (sqlText.includes('from "sessions"') && sqlText.includes("group by")) {
        pendingSideQueries += 1;
        if (!failedOneSideQuery) {
          failedOneSideQuery = true;
          return Promise.reject(new Error("side query also failed")).finally(
            () => {
              pendingSideQueries -= 1;
            }
          );
        }
        const res = origPoolQuery.apply(this, args) as Promise<unknown>;
        return res.finally(() => {
          pendingSideQueries -= 1;
        });
      }
      return origPoolQuery.apply(this, args);
    };

    try {
      await expect(
        getSessionsPage(projectId, { page: 1, pageSize: 50, groupBy: "daw" })
      ).rejects.toThrow("hydrate failed");
      expect(pendingSideQueries).toBe(0);

      await new Promise((resolve) => setImmediate(resolve));
      expect(unhandled).toEqual([]);
    } finally {
      pool.query = origPoolQuery;
      findManySpy.mockRestore();
      process.off("unhandledRejection", onUnhandled);
    }
  });

  it("settles in-flight hydratePage without unhandled rejections when a facet query fails", async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      unhandled.push(reason);
    };
    process.on("unhandledRejection", onUnhandled);

    const hydrateGate = deferred<void>();
    let hydrateSettled = false;

    const pool = db.$client as unknown as {
      query: (...args: unknown[]) => unknown;
    };
    const origPoolQuery = pool.query;
    const origFindMany = db.query.tracks.findMany.bind(db.query.tracks);

    const findManySpy = spyOn(db.query.tracks, "findMany").mockImplementation(
      (async (...args: Parameters<typeof db.query.tracks.findMany>) => {
        await hydrateGate.promise;
        try {
          return await origFindMany(...args);
        } finally {
          hydrateSettled = true;
        }
      }) as typeof db.query.tracks.findMany
    );

    let rejectedFacet = false;
    pool.query = function (this: unknown, ...args: unknown[]) {
      const sqlText = queryText(args).toLowerCase();
      if (
        !rejectedFacet &&
        sqlText.includes('from "tracks"') &&
        sqlText.includes("group by")
      ) {
        rejectedFacet = true;
        return Promise.reject(new Error("facet query failed"));
      }
      return origPoolQuery.apply(this, args);
    };

    try {
      const pagePromise = getTracksPage(
        projectId,
        trackQuerySchema.parse({
          page: 1,
          pageSize: 50,
          groupBy: "status",
        })
      );
      // Release hydratePage after the facet rejection has already occurred.
      await Promise.resolve();
      hydrateGate.resolve();

      let caught: unknown;
      try {
        await pagePromise;
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(Error);
      expect((caught as { cause?: Error }).cause?.message).toBe(
        "facet query failed"
      );
      expect(hydrateSettled).toBe(true);

      await new Promise((resolve) => setImmediate(resolve));
      expect(unhandled).toEqual([]);
    } finally {
      pool.query = origPoolQuery;
      findManySpy.mockRestore();
      process.off("unhandledRejection", onUnhandled);
    }
  });
});
