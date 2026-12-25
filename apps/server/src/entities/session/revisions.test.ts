import { and, asc, eq, inArray } from "drizzle-orm";
import { afterAll, describe, expect, it } from "bun:test";
import { db } from "../../db/index.js";
import { recordRevisions } from "../../db/queries/saves.js";
import { withDefaultLevel } from "../../db/queries/priority-levels.js";
import { samplesForSessions } from "../../db/queries/session-samples.js";
import { collectionTracks } from "../../db/schema/collections.js";
import type { SessionSample } from "../../db/schema/samples.js";
import { entityLabels, labels } from "../../db/schema/labels.js";
import { projects } from "../../db/schema/projects.js";
import { saves } from "../../db/schema/saves.js";
import { type NewSession, sessions } from "../../db/schema/sessions.js";
import { setupSuite } from "../../test/fixtures.js";
import { seedScale } from "../../test/priority.js";
import { updateSession } from "./queries.js";

const seededProjects: number[] = [];

const kick: SessionSample = {
  path: "/samples/kick.wav",
  kind: "project",
  status: "present",
};
const snare: SessionSample = {
  path: "/samples/snare.wav",
  kind: "library",
  status: "unknown",
};

let uniqueCounter = 0;
const unique = (label: string) =>
  `${label} ${Date.now()}-${uniqueCounter++}-${Math.random()
    .toString(36)
    .slice(2, 6)}`;

async function seedProject(): Promise<number> {
  const [project] = await db
    .insert(projects)
    .values({ name: unique("Saves Project") })
    .returning({ id: projects.id });
  const id = project!.id;
  seededProjects.push(id);
  await seedScale(id);
  return id;
}

async function seedSession(
  projectId: number,
  overrides: Partial<NewSession> = {}
): Promise<number> {
  const [row] = await db
    .insert(sessions)
    .values(
      await withDefaultLevel({
        name: unique("Session"),
        daw: "ableton",
        projectId,
        ...overrides,
      })
    )
    .returning({ id: sessions.id });
  return row!.id;
}

const savesFor = (sessionId: number) =>
  db
    .select()
    .from(saves)
    .where(eq(saves.sessionId, sessionId))
    .orderBy(asc(saves.fileUpdatedAt), asc(saves.id));

afterAll(async () => {
  if (seededProjects.length > 0) {
    await db.delete(projects).where(inArray(projects.id, seededProjects));
  }
});

describe("updateSession save recording", () => {
  it("records deduplicated saves on new localFileUpdatedAt and tags DAW/sample patches as scan vs app", async () => {
    const projectId = await seedProject();
    const sessionId = await seedSession(projectId);

    // No localFileUpdatedAt -> no save.
    await updateSession(sessionId, { name: unique("Renamed") });
    expect(await savesFor(sessionId)).toHaveLength(0);

    // Time-only -> app save, deduplicated on repeat.
    const t1 = new Date();
    await updateSession(sessionId, { localFileUpdatedAt: t1 });
    await updateSession(sessionId, { localFileUpdatedAt: t1 });
    const afterT1 = await savesFor(sessionId);
    expect(afterT1).toHaveLength(1);
    expect(afterT1[0]?.source).toBe("app");

    // DAW fields or samples -> scan save with ordered samplePaths snapshot.
    const t2 = new Date(t1.getTime() + 60_000);
    await updateSession(sessionId, {
      localFileUpdatedAt: t2,
      tempo: "128",
      samples: [snare, kick],
    });
    const afterT2 = await savesFor(sessionId);
    expect(afterT2).toHaveLength(2);
    expect(afterT2[1]).toMatchObject({
      source: "scan",
      meta: expect.objectContaining({ samplePaths: [snare.path, kick.path] }),
    });

    // Clearing samples with null removes rows and records empty path list.
    const t3 = new Date(t2.getTime() + 60_000);
    await updateSession(sessionId, { localFileUpdatedAt: t3, samples: null });
    expect(
      (await samplesForSessions([sessionId])).get(sessionId)
    ).toBeUndefined();
    const afterT3 = await savesFor(sessionId);
    expect(afterT3[2]?.meta?.samplePaths).toEqual([]);
  });

  it("rolls back row, samples, and save atomically when a write inside updateSession fails", async () => {
    const projectId = await seedProject();
    const name = unique("Untouched");
    const sessionId = await seedSession(projectId, { name });
    await updateSession(sessionId, { samples: [kick] });

    await expect(
      updateSession(sessionId, {
        name: unique("Renamed"),
        localFileUpdatedAt: new Date(),
        samples: [{ ...snare, path: "/samples/\u0000.wav" }],
      })
    ).rejects.toThrow();

    const [row] = await db
      .select({ name: sessions.name })
      .from(sessions)
      .where(eq(sessions.id, sessionId));
    expect(row?.name).toBe(name);
    expect((await samplesForSessions([sessionId])).get(sessionId)).toEqual([
      kick,
    ]);
    expect(await savesFor(sessionId)).toHaveLength(0);
  });
});

describe("session save and heatmap routes", () => {
  const suite = setupSuite("Session Saves Routes");
  const { requireProject, request, mkSession, mkTrack, mkCollection } = suite;

  async function observe(localFilepath: string, at: number) {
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
      },
    ]);
    expect(stored).toBe(1);
  }

  async function heatmapCount(query: string, day: string) {
    const from = Date.UTC(2026, 3, 1);
    const to = Date.UTC(2026, 3, 30);
    const res = await request(
      "viewer",
      `/projects/${suite.projectId}/heatmap?from=${from}&to=${to}&tz=UTC&${query}`
    );
    expect(res.status).toBe(200);
    const days = (await res.json()) as { day: string; saves: number }[];
    return days.find((d) => d.day === day)?.saves ?? 0;
  }

  it("gates session saves on project membership and rejects unknown time zones with 400", async () => {
    requireProject();
    const session = await mkSession({ localFilepath: unique("/mix/b.als") });

    expect(
      (await request("viewer", `/sessions/${session.id}/saves`)).status
    ).toBe(200);
    expect(
      (await request("outsider", `/sessions/${session.id}/saves`)).status
    ).toBe(404);
    expect(
      (
        await request(
          "viewer",
          `/projects/${suite.projectId}/heatmap?from=0&to=1&tz=Not/AZone`
        )
      ).status
    ).toBe(400);
  });

  it("buckets saves by requested timezone and aggregates across projects on /me/heatmap", async () => {
    requireProject();
    const localFilepath = unique("/mix/heatmap.als");
    await mkSession({ name: "Heatmap Session", localFilepath });

    await observe(localFilepath, Date.UTC(2026, 0, 15, 23, 30, 0));

    const from = Date.UTC(2026, 0, 15, 0, 0, 0);
    const to = Date.UTC(2026, 0, 17, 0, 0, 0);

    const utcDays = (await (
      await request(
        "viewer",
        `/projects/${suite.projectId}/heatmap?from=${from}&to=${to}&tz=UTC`
      )
    ).json()) as { day: string; saves: number }[];
    expect(utcDays.find((d) => d.day === "2026-01-15")?.saves).toBe(1);
    expect(utcDays.find((d) => d.day === "2026-01-16")).toBeUndefined();

    const sydneyDays = (await (
      await request(
        "viewer",
        `/projects/${suite.projectId}/heatmap?from=${from}&to=${to}&tz=Australia/Sydney`
      )
    ).json()) as { day: string; saves: number }[];
    expect(sydneyDays.find((d) => d.day === "2026-01-16")?.saves).toBe(1);
    expect(sydneyDays.find((d) => d.day === "2026-01-15")).toBeUndefined();

    const meDays = (await (
      await request("viewer", `/me/heatmap?from=${from}&to=${to}&tz=UTC`)
    ).json()) as { day: string; saves: number; projects: number }[];
    expect(meDays.find((d) => d.day === "2026-01-15")).toMatchObject({
      saves: 1,
      projects: 1,
    });
  });

  it("narrows project heatmap by collection, label, daw, and combined AND filters", async () => {
    requireProject();
    const trackId = await mkTrack(unique("Filtered"));
    const collectionId = await mkCollection(unique("A Collection"));
    await db.insert(collectionTracks).values({ collectionId, trackId });

    const matchPath = unique("/mix/match.als");
    const otherDawPath = unique("/mix/other.logicx");
    const matched = await mkSession({
      name: "Match",
      localFilepath: matchPath,
      trackId,
      daw: "ableton",
    });
    await mkSession({
      name: "Other DAW",
      localFilepath: otherDawPath,
      trackId,
      daw: "logic-pro",
    });

    const [label] = await db
      .insert(labels)
      .values({ name: unique("needs vocals"), projectId: suite.projectId })
      .returning({ id: labels.id });
    await db.insert(entityLabels).values({
      labelId: label!.id,
      entityType: "session",
      entityId: matched.id,
    });

    const at = Date.UTC(2026, 3, 13, 12, 0, 0);
    await observe(matchPath, at);
    await observe(otherDawPath, at);

    expect(
      await heatmapCount(`collectionId=${collectionId}`, "2026-04-13")
    ).toBe(2);
    expect(await heatmapCount(`labelId=${label!.id}`, "2026-04-13")).toBe(1);
    expect(await heatmapCount("daw=logic-pro", "2026-04-13")).toBe(1);
    expect(
      await heatmapCount(`trackId=${trackId}&daw=ableton`, "2026-04-13")
    ).toBe(1);
  });
});
