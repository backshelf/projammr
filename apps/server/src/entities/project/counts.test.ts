import { eq } from "drizzle-orm";
import pg from "pg";
import { describe, expect, it, spyOn } from "bun:test";
import { db } from "../../db/index.js";
import { withDefaultLevel } from "../../db/queries/priority-levels.js";
import { collections } from "../../db/schema/collections.js";
import { tracks } from "../../db/schema/tracks.js";
import { setupSuite } from "../../test/fixtures.js";
import { getSessionsPage, sessionQuerySchema } from "../session/queries.js";
import { getTracksPage, trackQuerySchema } from "../track/queries.js";
import { getProjectCounts } from "./queries.js";

const suite = setupSuite("ProjectCounts");
const { requireProject, request, requestAs, expectAccess, throwawayProject } =
  suite;

async function createTrackIn(
  projectId: number,
  actor: Parameters<typeof requestAs>[0],
  title: string
): Promise<number> {
  const res = await requestAs(actor, "/tracks", {
    method: "POST",
    body: JSON.stringify({ title, artists: ["A"], projectId }),
  });
  expect(res.status).toBe(201);
  return ((await res.json()) as { id: number }).id;
}

async function createSessionIn(
  projectId: number,
  actor: Parameters<typeof requestAs>[0],
  body: { name: string; trackId?: number }
): Promise<number> {
  const res = await requestAs(actor, "/sessions", {
    method: "POST",
    body: JSON.stringify({ daw: "ableton", projectId, ...body }),
  });
  expect(res.status).toBe(201);
  return ((await res.json()) as { id: number }).id;
}

function executedSql(calls: unknown[][]): string[] {
  return calls
    .map((args) => {
      const first = args[0];
      if (typeof first === "string") return first;
      if (first && typeof first === "object" && "text" in first) {
        return String((first as { text: unknown }).text);
      }
      return "";
    })
    .filter((text) => text.length > 0);
}

describe("GET /projects/:id/counts and getProjectCounts", () => {
  it("enforces project authorization and validates the id param", async () => {
    requireProject();

    await expectAccess(
      "GET",
      `/projects/${suite.projectId}/counts`,
      { viewer: 200, editor: 200, owner: 200 },
      undefined,
      (body) => {
        expect(body).toEqual({
          activeTracks: expect.any(Number),
          archivedTracks: expect.any(Number),
          archivedCollections: expect.any(Number),
          activeSessions: expect.any(Number),
        });
      }
    );

    const invalid = await request("viewer", "/projects/not-a-number/counts");
    expect(invalid.status).toBe(400);
  });

  it("matches getTracksPage and getSessionsPage across active tracks, archived tracks, active sessions, and sessions on archived tracks", async () => {
    requireProject();

    const target = await throwawayProject("Counts Parity Target");
    const other = await throwawayProject("Counts Parity Other");

    // Empty project baseline
    const emptyCounts = await getProjectCounts(target.id);
    expect(emptyCounts).toEqual({
      activeTracks: 0,
      archivedTracks: 0,
      archivedCollections: 0,
      activeSessions: 0,
    });

    // Seed active tracks, an archived track, unassigned session, active-track session,
    // and sessions attached to the archived track.
    const activeTrack1 = await createTrackIn(
      target.id,
      target.owner,
      "Active Track 1"
    );
    await createTrackIn(target.id, target.owner, "Active Track 2");
    const archivedTrack = await createTrackIn(
      target.id,
      target.owner,
      "Archived Track 1"
    );
    await db
      .update(tracks)
      .set({ archivedAt: new Date() })
      .where(eq(tracks.id, archivedTrack));

    await createSessionIn(target.id, target.owner, {
      name: "Unassigned Session",
    });
    await createSessionIn(target.id, target.owner, {
      name: "Active Track Session",
      trackId: activeTrack1,
    });
    await createSessionIn(target.id, target.owner, {
      name: "Archived Track Session 1",
      trackId: archivedTrack,
    });
    await createSessionIn(target.id, target.owner, {
      name: "Archived Track Session 2",
      trackId: archivedTrack,
    });

    // Seed another project to confirm strict project scoping.
    const otherArchivedTrack = await createTrackIn(
      other.id,
      other.owner,
      "Other Archived"
    );
    await db
      .update(tracks)
      .set({ archivedAt: new Date() })
      .where(eq(tracks.id, otherArchivedTrack));
    await createTrackIn(other.id, other.owner, "Other Active");
    await createSessionIn(other.id, other.owner, { name: "Other Session" });

    const [shelved] = await db
      .insert(collections)
      .values(
        await withDefaultLevel({
          projectId: target.id,
          title: "Shelved EP",
          archivedAt: new Date(),
        })
      )
      .returning({ id: collections.id });
    expect(shelved).toBeDefined();

    const [
      helperCounts,
      routeRes,
      activeTracksPage,
      archivedTracksPage,
      activeSessionsPage,
    ] = await Promise.all([
      getProjectCounts(target.id),
      requestAs(target.owner, `/projects/${target.id}/counts`),
      getTracksPage(
        target.id,
        trackQuerySchema.parse({ page: 1, pageSize: 1 })
      ),
      getTracksPage(
        target.id,
        trackQuerySchema.parse({ page: 1, pageSize: 1, archived: "only" })
      ),
      getSessionsPage(
        target.id,
        sessionQuerySchema.parse({ page: 1, pageSize: 1 })
      ),
    ]);

    expect(routeRes.status).toBe(200);
    const routeCounts = await routeRes.json();

    const expected = {
      activeTracks: activeTracksPage.rowCount,
      archivedTracks: archivedTracksPage.rowCount,
      archivedCollections: 1,
      activeSessions: activeSessionsPage.rowCount,
    };

    expect(expected).toEqual({
      activeTracks: 2,
      archivedTracks: 1,
      archivedCollections: 1,
      activeSessions: 2,
    });
    expect(helperCounts).toEqual(expected);
    expect(routeCounts).toEqual(expected);
  });

  it("executes at most two SQL COUNT(*) statements and zero facet or hydration queries", async () => {
    requireProject();

    const target = await throwawayProject("Counts Query Budget");
    const trackId = await createTrackIn(
      target.id,
      target.owner,
      "Budget Track"
    );
    await createSessionIn(target.id, target.owner, {
      name: "Budget Session",
      trackId,
    });

    const querySpy = spyOn(pg.Client.prototype, "query");
    querySpy.mockClear();

    try {
      const counts = await getProjectCounts(target.id);
      expect(counts).toEqual({
        activeTracks: 1,
        archivedTracks: 0,
        archivedCollections: 0,
        activeSessions: 1,
      });

      const sqls = executedSql(querySpy.mock.calls);
      expect(sqls.length).toBeLessThanOrEqual(2);
      expect(sqls.length).toBeGreaterThanOrEqual(1);
      for (const statement of sqls) {
        const lower = statement.toLowerCase();
        expect(lower).toContain("count(*)");
        expect(lower).not.toContain("group by");
        expect(lower).not.toContain("entity_labels");
        expect(lower).not.toContain("collection_tracks");
        expect(lower).not.toContain("track_relations");
        expect(lower).not.toContain("custom_field_values");
      }
    } finally {
      querySpy.mockRestore();
    }
  });
});
