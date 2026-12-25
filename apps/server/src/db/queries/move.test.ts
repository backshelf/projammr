import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { db, type Tx } from "../index.js";
import { activity } from "../schema/activity.js";
import { assets } from "../schema/assets.js";
import {
  collectionAttachments,
  sessionAttachments,
  trackAttachments,
} from "../schema/attachments.js";
import { users } from "../schema/auth.js";
import { collections, collectionTracks } from "../schema/collections.js";
import { comments } from "../schema/comments.js";
import { images } from "../schema/images.js";
import { entityLabels, labels } from "../schema/labels.js";
import { members, projects } from "../schema/projects.js";
import { repos } from "../schema/repos.js";
import { saves } from "../schema/saves.js";
import { sessionSamples } from "../schema/session-samples.js";
import { sessions } from "../schema/sessions.js";
import { statuses } from "../schema/statuses.js";
import { trackAudios, trackRelations, tracks } from "../schema/tracks.js";
import { OBJECT_READ_CONCURRENCY } from "../../lib/concurrency.js";
import {
  newStorageKey,
  readStoredBytes,
  removeStoredFile,
  setStorageBackend,
  storageBackend,
  storeBytes,
  storedFileExists,
  storedFilePath,
  type StorageBackend,
} from "../../lib/storage.js";
import { getCollection } from "../../entities/collection/queries.js";
import { deleteProjectRow } from "../../entities/project/queries.js";
import { getTrack } from "../../entities/track/queries.js";
import {
  bulkMoveSessions,
  bulkUpdateSessions,
  createSession,
  updateSession,
} from "../../entities/session/queries.js";
import { withProjectPolicyForTest } from "./project-policy.js";
import { holdTransaction } from "../../test/held-transaction.js";
import { seedScale } from "../../test/priority.js";
import { adoptSet } from "./repos.js";
import { fieldKey, setValues } from "./custom-fields.js";
import { priorityLevels } from "../schema/priority-levels.js";
import {
  createPriorityLevel,
  updatePriorityLevel,
  withDefaultLevel,
} from "./priority-levels.js";
import {
  type CustomField,
  customFields,
  customFieldValues,
} from "../schema/custom-fields.js";
import {
  type DroppedField,
  moveCollectionToProject,
  moveEntities,
  moveSessionToProject,
  moveTrackToProject,
  previewMove,
} from "./move.js";
import {
  createRelationType,
  getRelationTypes,
  relationTypeByName,
  seedRelationTypes,
} from "./track-relation-types.js";

/**
 * The rule the move implements turns on what a row shares with the project it
 * is leaving, so every case needs two projects and a member who may write in
 * both. Each test seeds its own pair; `afterAll` drops them and the cascade
 * takes everything the test wrote with them.
 */
let actorId: string;
let outsiderId: string;
const seededProjects: number[] = [];

let uniqueCounter = 0;
const unique = (label: string) =>
  `${label} ${Date.now()}-${uniqueCounter++}-${Math.random()
    .toString(36)
    .slice(2, 6)}`;

async function seedUser(name: string): Promise<string> {
  const id = unique(name).replace(/[^a-zA-Z0-9]/g, "");
  await db.insert(users).values({
    id,
    name,
    email: `${id}@example.com`,
  });
  return id;
}

/** A project the actor is an editor in, registered for teardown. */
async function seedProject(label: string): Promise<number> {
  const [project] = await db
    .insert(projects)
    .values({ name: unique(label) })
    .returning({ id: projects.id });
  const id = project!.id;
  seededProjects.push(id);
  await seedScale(id);
  await seedRelationTypes(db, id);
  await db
    .insert(members)
    .values({ projectId: id, userId: actorId, role: "editor" });
  return id;
}

/** A project's relation type of this name. */
async function relationTypeId(projectId: number, name: string) {
  const type = await relationTypeByName(projectId, name);
  if (!type) throw new Error(`project ${projectId} has no type "${name}"`);
  return type.id;
}

/** A source and a target project, both writable by the actor. */
async function seedPair(): Promise<{ source: number; target: number }> {
  return {
    source: await seedProject("Move Source"),
    target: await seedProject("Move Target"),
  };
}

/** A project the actor can only view, for the "refused in the target" cases. */
async function seedViewerOnlyProject(label: string): Promise<number> {
  const [project] = await db
    .insert(projects)
    .values({ name: unique(label) })
    .returning({ id: projects.id });
  const id = project!.id;
  seededProjects.push(id);
  await seedScale(id);
  await db
    .insert(members)
    .values({ projectId: id, userId: actorId, role: "viewer" });
  return id;
}

async function seedTrack(
  projectId: number,
  title = "Track",
  priorityId?: number
): Promise<number> {
  const [row] = await db
    .insert(tracks)
    .values(
      await withDefaultLevel({
        title: unique(title),
        artists: [],
        projectId,
        priorityId,
      })
    )
    .returning({ id: tracks.id });
  return row!.id;
}

async function seedCollection(
  projectId: number,
  title = "Collection",
  priorityId?: number
): Promise<number> {
  const [row] = await db
    .insert(collections)
    .values(
      await withDefaultLevel({ title: unique(title), projectId, priorityId })
    )
    .returning({ id: collections.id });
  return row!.id;
}

async function seedSession(
  projectId: number,
  trackId: number | null = null,
  priorityId?: number
): Promise<number> {
  const [row] = await db
    .insert(sessions)
    .values(
      await withDefaultLevel({
        name: unique("Session"),
        daw: "Ableton",
        projectId,
        trackId,
        priorityId,
      })
    )
    .returning({ id: sessions.id });
  return row!.id;
}

async function seedAsset(projectId: number): Promise<number> {
  const [row] = await db
    .insert(assets)
    .values({
      name: unique("Asset"),
      type: "audio/wav",
      size: 1,
      assetPath: `assets/${unique("path").replace(/[^a-zA-Z0-9]/g, "")}.wav`,
      projectId,
    })
    .returning({ id: assets.id });
  return row!.id;
}

async function seedStatus(
  projectId: number | null,
  name: string
): Promise<number> {
  const [row] = await db
    .insert(statuses)
    .values({ name, projectId, percentage: 50 })
    .returning({ id: statuses.id });
  return row!.id;
}

async function seedLabel(
  projectId: number,
  name: string,
  colourHex = "#123456"
): Promise<number> {
  const [row] = await db
    .insert(labels)
    .values({ projectId, name, colourHex })
    .returning({ id: labels.id });
  return row!.id;
}

const projectOfAsset = async (id: number) =>
  (
    await db
      .select({ projectId: assets.projectId })
      .from(assets)
      .where(eq(assets.id, id))
  )[0]?.projectId;

const projectOfTrack = async (id: number) =>
  (
    await db
      .select({ projectId: tracks.projectId })
      .from(tracks)
      .where(eq(tracks.id, id))
  )[0]?.projectId;

const trackAttachmentIds = async (trackId: number) =>
  (
    await db
      .select({ assetId: trackAttachments.assetId })
      .from(trackAttachments)
      .where(eq(trackAttachments.trackId, trackId))
  ).map((row) => row.assetId);

beforeAll(async () => {
  actorId = await seedUser("MoveActor");
  outsiderId = await seedUser("MoveOutsider");
});

afterAll(async () => {
  if (seededProjects.length > 0) {
    await db.transaction(async (tx) => {
      for (const projectId of seededProjects) {
        await deleteProjectRow(tx, projectId);
      }
    });
  }
  await db.delete(users).where(inArray(users.id, [actorId, outsiderId]));
});

describe("moving a track between projects", () => {
  it("carries the assets only it references and unlinks the shared ones", async () => {
    const { source, target } = await seedPair();
    const trackId = await seedTrack(source, "Exclusive Owner");
    const bystander = await seedTrack(source, "Bystander");

    const exclusive = await seedAsset(source);
    const shared = await seedAsset(source);
    await db.insert(trackAttachments).values([
      { trackId, assetId: exclusive },
      { trackId, assetId: shared },
      { trackId: bystander, assetId: shared },
    ]);

    await moveTrackToProject(trackId, target, actorId);

    expect(await projectOfTrack(trackId)).toBe(target);
    expect(await projectOfAsset(exclusive)).toBe(target);
    expect(await projectOfAsset(shared)).toBe(source);
    expect(await trackAttachmentIds(trackId)).toEqual([exclusive]);
  });

  it("takes its sessions and audios with it", async () => {
    const { source, target } = await seedPair();
    const trackId = await seedTrack(source);
    const sessionId = await seedSession(source, trackId);
    const audioAsset = await seedAsset(source);
    await db
      .insert(trackAudios)
      .values({ trackId, assetId: audioAsset, version: 1 });

    await moveTrackToProject(trackId, target, actorId);

    const [session] = await db
      .select({ projectId: sessions.projectId, trackId: sessions.trackId })
      .from(sessions)
      .where(eq(sessions.id, sessionId));
    expect(session).toEqual({ projectId: target, trackId });
    expect(await projectOfAsset(audioAsset)).toBe(target);
  });

  it("drops an audio whose asset the source project still uses elsewhere", async () => {
    const { source, target } = await seedPair();
    const trackId = await seedTrack(source);
    const bystander = await seedTrack(source, "Bystander");
    const shared = await seedAsset(source);
    const spectrogramKey = newStorageKey("analysis", "png");
    await Bun.write(storedFilePath(spectrogramKey), "png");

    await db
      .insert(trackAudios)
      .values({ trackId, assetId: shared, version: 1, spectrogramKey });
    await db
      .insert(trackAttachments)
      .values({ trackId: bystander, assetId: shared });

    await moveTrackToProject(trackId, target, actorId);

    expect(await projectOfAsset(shared)).toBe(source);
    const audios = await db
      .select()
      .from(trackAudios)
      .where(eq(trackAudios.trackId, trackId));
    expect(audios).toHaveLength(0);
    // The dropped version's spectrogram goes with it once the move commits.
    expect(await Bun.file(storedFilePath(spectrogramKey)).exists()).toBe(false);
  });

  it("leaves the collections it was in behind", async () => {
    const { source, target } = await seedPair();
    const trackId = await seedTrack(source);
    const collectionId = await seedCollection(source);
    await db.insert(collectionTracks).values({ collectionId, trackId });

    await moveTrackToProject(trackId, target, actorId);

    const memberships = await db
      .select()
      .from(collectionTracks)
      .where(eq(collectionTracks.trackId, trackId));
    expect(memberships).toHaveLength(0);
  });

  it("drops a relation to a track staying behind", async () => {
    const { source, target } = await seedPair();
    const moving = await seedTrack(source, "Moving");
    const staying = await seedTrack(source, "Staying");
    await db.insert(trackRelations).values({
      fromTrackId: moving,
      toTrackId: staying,
      relationTypeId: await relationTypeId(source, "remix"),
    });

    await moveTrackToProject(moving, target, actorId);

    const remaining = await db
      .select()
      .from(trackRelations)
      .where(eq(trackRelations.fromTrackId, moving));
    expect(remaining).toHaveLength(0);
  });

  it("keeps a relation between two tracks that move together, on the target's type of the same name", async () => {
    const { source, target } = await seedPair();
    const first = await seedTrack(source, "Pair A");
    const second = await seedTrack(source, "Pair B");
    const collectionId = await seedCollection(source);
    await db.insert(collectionTracks).values([
      { collectionId, trackId: first },
      { collectionId, trackId: second },
    ]);
    await db.insert(trackRelations).values([
      {
        fromTrackId: first,
        toTrackId: second,
        relationTypeId: await relationTypeId(source, "remix"),
      },
      {
        fromTrackId: second,
        toTrackId: first,
        relationTypeId: await relationTypeId(source, "live version"),
      },
    ]);
    const targetTypesBefore = await getRelationTypes(target);

    await moveCollectionToProject(collectionId, target, actorId);

    expect(await projectOfTrack(first)).toBe(target);
    expect(await projectOfTrack(second)).toBe(target);
    const remaining = await db
      .select({
        fromTrackId: trackRelations.fromTrackId,
        relationTypeId: trackRelations.relationTypeId,
      })
      .from(trackRelations)
      .where(inArray(trackRelations.fromTrackId, [first, second]))
      .orderBy(trackRelations.fromTrackId);
    expect(remaining).toEqual([
      {
        fromTrackId: first,
        relationTypeId: await relationTypeId(target, "remix"),
      },
      {
        fromTrackId: second,
        relationTypeId: await relationTypeId(target, "live version"),
      },
    ]);
    // The target already had both names, so its list is as it was.
    expect(
      (await getRelationTypes(target)).map(({ id, name, rank }) => ({
        id,
        name,
        rank,
      }))
    ).toEqual(
      targetTypesBefore.map(({ id, name, rank }) => ({ id, name, rank }))
    );
  });

  it("gives the target the types it has no name for, after its last, and leaves the source's alone", async () => {
    const { source, target } = await seedPair();
    const first = await seedTrack(source, "Sampled A");
    const second = await seedTrack(source, "Sampled B");
    const collectionId = await seedCollection(source);
    await db.insert(collectionTracks).values([
      { collectionId, trackId: first },
      { collectionId, trackId: second },
    ]);
    const sampled = await createRelationType(
      source,
      { name: "sampled in" },
      actorId
    );
    const quoted = await createRelationType(
      source,
      { name: "quoted in" },
      actorId
    );
    await db.insert(trackRelations).values([
      { fromTrackId: first, toTrackId: second, relationTypeId: quoted.id },
      { fromTrackId: second, toTrackId: first, relationTypeId: sampled.id },
    ]);

    await moveCollectionToProject(collectionId, target, actorId);

    const targetTypes = await getRelationTypes(target);
    expect(
      targetTypes.slice(-2).map(({ name, inUse }) => ({ name, inUse }))
    ).toEqual([
      { name: "sampled in", inUse: 1 },
      { name: "quoted in", inUse: 1 },
    ]);
    expect(targetTypes.at(-1)!.rank).toBeGreaterThan(targetTypes.at(-3)!.rank);
    const [moved] = await db
      .select({ relationTypeId: trackRelations.relationTypeId })
      .from(trackRelations)
      .where(eq(trackRelations.fromTrackId, first));
    expect(moved?.relationTypeId).toBe(
      await relationTypeId(target, "quoted in")
    );

    // The source keeps its own types, now unused.
    const sourceTypes = await getRelationTypes(source);
    expect(
      sourceTypes
        .filter((type) => type.id === sampled.id || type.id === quoted.id)
        .map((type) => type.inUse)
    ).toEqual([0, 0]);
  });

  it("carries its comments into the target project", async () => {
    const { source, target } = await seedPair();
    const trackId = await seedTrack(source);
    const [comment] = await db
      .insert(comments)
      .values({
        targetType: "track",
        targetId: trackId,
        projectId: source,
        content: "Needs more cowbell",
      })
      .returning({ id: comments.id });

    await moveTrackToProject(trackId, target, actorId);

    const [row] = await db
      .select({ projectId: comments.projectId })
      .from(comments)
      .where(eq(comments.id, comment!.id));
    expect(row?.projectId).toBe(target);
  });

  it("moves a track that owns nothing at all", async () => {
    const { source, target } = await seedPair();
    const trackId = await seedTrack(source, "Bare");

    await moveTrackToProject(trackId, target, actorId);

    expect(await projectOfTrack(trackId)).toBe(target);
  });
});

describe("moving a collection between projects", () => {
  it("takes the tracks it alone holds and leaves the shared ones", async () => {
    const { source, target } = await seedPair();
    const moving = await seedCollection(source, "Moving");
    const staying = await seedCollection(source, "Staying");
    const exclusive = await seedTrack(source, "Exclusive Track");
    const shared = await seedTrack(source, "Shared Track");

    await db.insert(collectionTracks).values([
      { collectionId: moving, trackId: exclusive },
      { collectionId: moving, trackId: shared },
      { collectionId: staying, trackId: shared },
    ]);

    await moveCollectionToProject(moving, target, actorId);

    expect(await projectOfTrack(exclusive)).toBe(target);
    expect(await projectOfTrack(shared)).toBe(source);

    const remaining = await db
      .select({ trackId: collectionTracks.trackId })
      .from(collectionTracks)
      .where(eq(collectionTracks.collectionId, moving));
    expect(remaining.map((row) => row.trackId)).toEqual([exclusive]);
  });

  it("unlinks an attachment the source project still uses", async () => {
    const { source, target } = await seedPair();
    const collectionId = await seedCollection(source);
    const bystander = await seedTrack(source, "Bystander");
    const shared = await seedAsset(source);

    await db.insert(collectionAttachments).values({
      collectionId,
      assetId: shared,
    });
    await db
      .insert(trackAttachments)
      .values({ trackId: bystander, assetId: shared });

    await moveCollectionToProject(collectionId, target, actorId);

    expect(await projectOfAsset(shared)).toBe(source);
    const remaining = await db
      .select()
      .from(collectionAttachments)
      .where(eq(collectionAttachments.collectionId, collectionId));
    expect(remaining).toHaveLength(0);
  });

  it("moves an empty collection", async () => {
    const { source, target } = await seedPair();
    const collectionId = await seedCollection(source, "Empty");

    await moveCollectionToProject(collectionId, target, actorId);

    const [row] = await db
      .select({ projectId: collections.projectId })
      .from(collections)
      .where(eq(collections.id, collectionId));
    expect(row?.projectId).toBe(target);
  });
});

describe("moving a session between projects", () => {
  it("clears the track link when the track stays behind", async () => {
    const { source, target } = await seedPair();
    const trackId = await seedTrack(source);
    const sessionId = await seedSession(source, trackId);

    await moveSessionToProject(sessionId, target, actorId);

    const [row] = await db
      .select({ projectId: sessions.projectId, trackId: sessions.trackId })
      .from(sessions)
      .where(eq(sessions.id, sessionId));
    expect(row).toEqual({ projectId: target, trackId: null });
    expect(await projectOfTrack(trackId)).toBe(source);
  });

  it("rewrites its saves' project_id", async () => {
    const { source, target } = await seedPair();
    const sessionId = await seedSession(source);
    const [save] = await db
      .insert(saves)
      .values({
        sessionId,
        projectId: source,
        fileUpdatedAt: new Date(),
        source: "scan",
      })
      .returning({ id: saves.id });

    await moveSessionToProject(sessionId, target, actorId);

    const [row] = await db
      .select({ projectId: saves.projectId })
      .from(saves)
      .where(eq(saves.id, save!.id));
    expect(row?.projectId).toBe(target);
  });

  it("rewrites its samples' project_id", async () => {
    const { source, target } = await seedPair();
    const sessionId = await seedSession(source);
    await db.insert(sessionSamples).values({
      sessionId,
      projectId: source,
      path: "Samples/kick.wav",
      kind: "project",
      status: "present",
      position: 0,
    });

    await moveSessionToProject(sessionId, target, actorId);

    const rows = await db
      .select({ projectId: sessionSamples.projectId })
      .from(sessionSamples)
      .where(eq(sessionSamples.sessionId, sessionId));
    expect(rows).toEqual([{ projectId: target }]);
  });

  it("carries an attachment nothing else references", async () => {
    const { source, target } = await seedPair();
    const sessionId = await seedSession(source);
    const exclusive = await seedAsset(source);
    const shared = await seedAsset(source);
    const bystander = await seedTrack(source, "Bystander");

    await db.insert(sessionAttachments).values([
      { sessionId, assetId: exclusive },
      { sessionId, assetId: shared },
    ]);
    await db
      .insert(trackAttachments)
      .values({ trackId: bystander, assetId: shared });

    await moveSessionToProject(sessionId, target, actorId);

    expect(await projectOfAsset(exclusive)).toBe(target);
    expect(await projectOfAsset(shared)).toBe(source);

    const remaining = await db
      .select({ assetId: sessionAttachments.assetId })
      .from(sessionAttachments)
      .where(eq(sessionAttachments.sessionId, sessionId));
    expect(remaining.map((row) => row.assetId)).toEqual([exclusive]);
  });
});

describe("moving many entities", () => {
  it("moves three tracks with exclusive and shared sessions, cascading each row", async () => {
    const { source, target } = await seedPair();
    const trackIds = [
      await seedTrack(source, "Bulk A"),
      await seedTrack(source, "Bulk B"),
      await seedTrack(source, "Bulk C"),
    ];
    const sessionIds = await Promise.all(
      trackIds.map((trackId) => seedSession(source, trackId))
    );
    const bystander = await seedTrack(source, "Bystander");
    const shared = await seedAsset(source);
    await db
      .insert(trackAttachments)
      .values(trackIds.map((trackId) => ({ trackId, assetId: shared })));
    await db
      .insert(trackAttachments)
      .values({ trackId: bystander, assetId: shared });

    const moved = await moveEntities(
      "track",
      trackIds,
      source,
      target,
      actorId
    );

    expect(moved.ids.sort((a, b) => a - b)).toEqual(
      [...trackIds].sort((a, b) => a - b)
    );
    for (const trackId of trackIds) {
      expect(await projectOfTrack(trackId)).toBe(target);
    }
    const sessionRows = await db
      .select({ projectId: sessions.projectId })
      .from(sessions)
      .where(inArray(sessions.id, sessionIds));
    for (const row of sessionRows) expect(row.projectId).toBe(target);
    // The asset is still referenced by the bystander track staying in the
    // source project, so it stays behind rather than following the three.
    expect(await projectOfAsset(shared)).toBe(source);
  });

  it("drops the tracks a collection selection shares with a collection staying behind", async () => {
    const { source, target } = await seedPair();
    const moving = [
      await seedCollection(source, "Moving A"),
      await seedCollection(source, "Moving B"),
    ];
    const staying = await seedCollection(source, "Staying");
    const exclusive = await seedTrack(source, "Exclusive");
    const shared = await seedTrack(source, "Shared");

    await db.insert(collectionTracks).values([
      { collectionId: moving[0]!, trackId: exclusive },
      { collectionId: moving[1]!, trackId: shared },
      { collectionId: staying, trackId: shared },
    ]);

    await moveEntities("collection", moving, source, target, actorId);

    expect(await projectOfTrack(exclusive)).toBe(target);
    expect(await projectOfTrack(shared)).toBe(source);
    for (const collectionId of moving) {
      const [row] = await db
        .select({ projectId: collections.projectId })
        .from(collections)
        .where(eq(collections.id, collectionId));
      expect(row?.projectId).toBe(target);
    }
  });

  it("clears every moved session's track link left behind", async () => {
    const { source, target } = await seedPair();
    const trackId = await seedTrack(source);
    const sessionIds = [
      await seedSession(source, trackId),
      await seedSession(source, null),
    ];

    await moveEntities("session", sessionIds, source, target, actorId);

    const rows = await db
      .select({ id: sessions.id, trackId: sessions.trackId })
      .from(sessions)
      .where(inArray(sessions.id, sessionIds));
    for (const row of rows) expect(row.trackId).toBeNull();
    expect(await projectOfTrack(trackId)).toBe(source);
  });

  it("refuses when the actor is only a viewer in the target, and nothing moves", async () => {
    const source = await seedProject("Bulk Source");
    const target = await seedViewerOnlyProject("Bulk Target Viewer");
    const trackIds = [
      await seedTrack(source, "Guarded A"),
      await seedTrack(source, "Guarded B"),
    ];

    await expect(
      moveEntities("track", trackIds, source, target, actorId)
    ).rejects.toMatchObject({ status: 403 });

    for (const trackId of trackIds) {
      expect(await projectOfTrack(trackId)).toBe(source);
    }
  });

  it("moves none of the selection when one id belongs to another project", async () => {
    const { source, target } = await seedPair();
    const elsewhere = await seedProject("Bulk Elsewhere");
    const trackId = await seedTrack(source, "In Selection");
    const foreignTrackId = await seedTrack(elsewhere, "Not In Source");

    await expect(
      moveEntities("track", [trackId, foreignTrackId], source, target, actorId)
    ).rejects.toMatchObject({ status: 404 });

    expect(await projectOfTrack(trackId)).toBe(source);
    expect(await projectOfTrack(foreignTrackId)).toBe(elsewhere);
  });
});

describe("remapping a moved entity's status", () => {
  it("re-points a project status the target also defines", async () => {
    const { source, target } = await seedPair();
    const name = unique("Mixing");
    const sourceStatus = await seedStatus(source, name);
    const targetStatus = await seedStatus(target, name);
    const trackId = await seedTrack(source);
    await db
      .update(tracks)
      .set({ statusId: sourceStatus })
      .where(eq(tracks.id, trackId));

    await moveTrackToProject(trackId, target, actorId);

    const [row] = await db
      .select({ statusId: tracks.statusId })
      .from(tracks)
      .where(eq(tracks.id, trackId));
    expect(row?.statusId).toBe(targetStatus);
  });

  it("falls back to the target's first status when it has none of that name", async () => {
    const { source, target } = await seedPair();
    const first = await seedStatus(target, unique("First"));
    const trackId = await seedTrack(source);
    const shared = await seedStatus(null, unique("Shared"));
    await db
      .update(tracks)
      .set({ statusId: shared })
      .where(eq(tracks.id, trackId));

    await moveTrackToProject(trackId, target, actorId);

    const [row] = await db
      .select({ statusId: tracks.statusId })
      .from(tracks)
      .where(eq(tracks.id, trackId));
    expect(row?.statusId).toBe(first);
    await db.delete(statuses).where(eq(statuses.id, shared));
  });

  it("falls back to the default global status when the target has none of its own", async () => {
    const { source, target } = await seedPair();
    const sourceStatus = await seedStatus(source, unique("Only Here"));
    const collectionId = await seedCollection(source);
    const trackId = await seedTrack(source);
    await db
      .update(collections)
      .set({ statusId: sourceStatus })
      .where(eq(collections.id, collectionId));
    await db
      .update(tracks)
      .set({ statusId: sourceStatus })
      .where(eq(tracks.id, trackId));

    await moveCollectionToProject(collectionId, target, actorId);
    await moveTrackToProject(trackId, target, actorId);

    const [collRow] = await db
      .select({ statusId: collections.statusId })
      .from(collections)
      .where(eq(collections.id, collectionId));
    const [trackRow] = await db
      .select({ statusId: tracks.statusId })
      .from(tracks)
      .where(eq(tracks.id, trackId));
    expect(collRow?.statusId).toBe(1);
    expect(trackRow?.statusId).toBe(1);

    const fetchedTrack = await getTrack(trackId);
    expect(fetchedTrack.status).toMatchObject({ id: 1 });
    const fetchedColl = await getCollection(collectionId);
    expect(fetchedColl.status).toMatchObject({ id: 1 });
  });

  it("leaves a global status alone when the target has none of its own", async () => {
    const { source, target } = await seedPair();
    const globalStatus = await seedStatus(null, unique("Global"));
    const trackId = await seedTrack(source);
    await db
      .update(tracks)
      .set({ statusId: globalStatus })
      .where(eq(tracks.id, trackId));

    await moveTrackToProject(trackId, target, actorId);

    const [row] = await db
      .select({ statusId: tracks.statusId })
      .from(tracks)
      .where(eq(tracks.id, trackId));
    expect(row?.statusId).toBe(globalStatus);

    await db.delete(statuses).where(eq(statuses.id, globalStatus));
  });
});

describe("remapping a moved entity's priority", () => {
  /** A project's level of this name. */
  const levelOf = async (projectId: number, name: string) => {
    const [row] = await db
      .select({ id: priorityLevels.id })
      .from(priorityLevels)
      .where(
        and(
          eq(priorityLevels.projectId, projectId),
          eq(priorityLevels.name, name)
        )
      );
    return row!.id;
  };

  /** A level only the source project's scale has. */
  const seedOwnLevel = async (projectId: number, name: string) =>
    (await createPriorityLevel(projectId, { name, colour: "#AA3366" }, actorId))
      .id;

  const priorityOf = async (
    table: typeof tracks | typeof collections | typeof sessions,
    id: number
  ) =>
    (
      await db
        .select({ priorityId: table.priorityId })
        .from(table)
        .where(eq(table.id, id))
    )[0]?.priorityId;

  it("re-points every moved row at the target's level of the same name", async () => {
    const { source, target } = await seedPair();
    const trackId = await seedTrack(
      source,
      "Remap",
      await levelOf(source, "High")
    );
    const sessionId = await seedSession(
      source,
      trackId,
      await levelOf(source, "Low")
    );

    const moved = await moveTrackToProject(trackId, target, actorId);

    expect(moved.priorityId).toBe(await levelOf(target, "High"));
    expect(await priorityOf(sessions, sessionId)).toBe(
      await levelOf(target, "Low")
    );
    expect(moved.priorityFallbacks).toEqual([]);
  });

  it("falls back to the target's default for a name its scale lacks, and reports it", async () => {
    const { source, target } = await seedPair();
    const mixdown = await seedOwnLevel(source, "Mixdown");
    const trackId = await seedTrack(source, "Fallback", mixdown);
    const sessionId = await seedSession(source, trackId, mixdown);
    await updatePriorityLevel(
      target,
      await levelOf(target, "Low"),
      { isDefault: true },
      actorId
    );

    const moved = await moveTrackToProject(trackId, target, actorId);

    const targetDefault = await levelOf(target, "Low");
    expect(moved.priorityId).toBe(targetDefault);
    expect(await priorityOf(sessions, sessionId)).toBe(targetDefault);
    expect(moved.priorityFallbacks).toEqual([
      { from: "Mixdown", to: "Low", count: 2 },
    ]);
  });

  it("remaps a collection and the tracks it carries, each by its own name", async () => {
    const { source, target } = await seedPair();
    const collectionId = await seedCollection(
      source,
      "Remap EP",
      await seedOwnLevel(source, "Release Week")
    );
    const trackId = await seedTrack(
      source,
      "EP Track",
      await levelOf(source, "Urgent")
    );
    await db.insert(collectionTracks).values({ collectionId, trackId });

    const moved = await moveCollectionToProject(collectionId, target, actorId);

    expect(moved.priorityId).toBe(await levelOf(target, "None"));
    expect(await priorityOf(tracks, trackId)).toBe(
      await levelOf(target, "Urgent")
    );
    expect(moved.priorityFallbacks).toEqual([
      { from: "Release Week", to: "None", count: 1 },
    ]);
  });

  it("reports the fallbacks of a bulk move across every row it carried", async () => {
    const { source, target } = await seedPair();
    const draft = await seedOwnLevel(source, "Draft");
    const later = await seedOwnLevel(source, "Later");
    const sessionIds = [
      await seedSession(source, null, draft),
      await seedSession(source, null, draft),
      await seedSession(source, null, later),
      await seedSession(source, null, await levelOf(source, "Medium")),
    ];

    const { priorityFallbacks } = await moveEntities(
      "session",
      sessionIds,
      source,
      target,
      actorId
    );

    expect(priorityFallbacks).toEqual([
      { from: "Draft", to: "None", count: 2 },
      { from: "Later", to: "None", count: 1 },
    ]);
    expect(await priorityOf(sessions, sessionIds[3]!)).toBe(
      await levelOf(target, "Medium")
    );
  });
});

describe("remapping a moved entity's labels", () => {
  it("creates the label in the target project with the same colour", async () => {
    const { source, target } = await seedPair();
    const name = unique("Needs Vocals");
    const sourceLabel = await seedLabel(source, name, "#ABCDEF");
    const trackId = await seedTrack(source);
    await db.insert(entityLabels).values({
      labelId: sourceLabel,
      entityType: "track",
      entityId: trackId,
    });

    await moveTrackToProject(trackId, target, actorId);

    const [created] = await db
      .select({ id: labels.id, colourHex: labels.colourHex })
      .from(labels)
      .where(and(eq(labels.projectId, target), eq(labels.name, name)));
    expect(created?.colourHex).toBe("#ABCDEF");

    const links = await db
      .select({ labelId: entityLabels.labelId })
      .from(entityLabels)
      .where(
        and(
          eq(entityLabels.entityType, "track"),
          eq(entityLabels.entityId, trackId)
        )
      );
    expect(links.map((row) => row.labelId)).toEqual([created!.id]);
  });

  it("reuses the target project's label of the same name", async () => {
    const { source, target } = await seedPair();
    const name = unique("Sample Clearance");
    const sourceLabel = await seedLabel(source, name, "#111111");
    const targetLabel = await seedLabel(target, name, "#222222");
    const trackId = await seedTrack(source);
    await db.insert(entityLabels).values({
      labelId: sourceLabel,
      entityType: "track",
      entityId: trackId,
    });

    await moveTrackToProject(trackId, target, actorId);

    const inTarget = await db
      .select({ id: labels.id })
      .from(labels)
      .where(and(eq(labels.projectId, target), eq(labels.name, name)));
    expect(inTarget.map((row) => row.id)).toEqual([targetLabel]);

    const links = await db
      .select({ labelId: entityLabels.labelId })
      .from(entityLabels)
      .where(
        and(
          eq(entityLabels.entityType, "track"),
          eq(entityLabels.entityId, trackId)
        )
      );
    expect(links.map((row) => row.labelId)).toEqual([targetLabel]);
  });
});

describe("refusing a move", () => {
  it("refuses a caller who cannot write in the target project", async () => {
    const { source, target } = await seedPair();
    const trackId = await seedTrack(source);

    await expect(
      moveTrackToProject(trackId, target, outsiderId)
    ).rejects.toMatchObject({ status: 403 });

    expect(await projectOfTrack(trackId)).toBe(source);
  });

  it("refuses a move into the project the entity is already in", async () => {
    const { source } = await seedPair();
    const trackId = await seedTrack(source);

    await expect(
      moveTrackToProject(trackId, source, actorId)
    ).rejects.toMatchObject({ status: 400 });
  });

  it("answers 404 for an entity that is not there", async () => {
    const { target } = await seedPair();

    await expect(moveTrackToProject(-1, target, actorId)).rejects.toMatchObject(
      { status: 404 }
    );
  });
});

describe("refusing to move a session a dit repo holds", () => {
  /** A repo in `projectId` that has adopted the session as a set. */
  async function adoptIntoRepo(projectId: number, sessionId: number) {
    const [repo] = await db
      .insert(repos)
      .values({ projectId, name: unique("Repo") })
      .returning({ id: repos.id, name: repos.name });
    await db
      .update(sessions)
      .set({ repoId: repo!.id, ditSetId: unique("set") })
      .where(eq(sessions.id, sessionId));
    return repo!;
  }

  const projectOfSession = async (id: number) =>
    (
      await db
        .select({ projectId: sessions.projectId })
        .from(sessions)
        .where(eq(sessions.id, id))
    )[0]?.projectId;

  const projectOfCollection = async (id: number) =>
    (
      await db
        .select({ projectId: collections.projectId })
        .from(collections)
        .where(eq(collections.id, id))
    )[0]?.projectId;

  const refusal = (sessionName: string, repoName: string) =>
    `Session "${sessionName}" is a dit set in repo "${repoName}"; a session in a repo can't move to another project.`;

  const nameOfSession = async (id: number) =>
    (
      await db
        .select({ name: sessions.name })
        .from(sessions)
        .where(eq(sessions.id, id))
    )[0]!.name;

  it("refuses a single session move and leaves the row where it was", async () => {
    const { source, target } = await seedPair();
    const sessionId = await seedSession(source);
    const repo = await adoptIntoRepo(source, sessionId);
    const sessionName = await nameOfSession(sessionId);

    await expect(
      moveSessionToProject(sessionId, target, actorId)
    ).rejects.toMatchObject({
      status: 409,
      message: refusal(sessionName, repo.name),
    });

    expect(await projectOfSession(sessionId)).toBe(source);
  });

  it("refuses a bulk session move without moving the sessions outside a repo", async () => {
    const { source, target } = await seedPair();
    const free = await seedSession(source);
    const held = await seedSession(source);
    const repo = await adoptIntoRepo(source, held);
    const heldName = await nameOfSession(held);

    await expect(
      moveEntities("session", [free, held], source, target, actorId)
    ).rejects.toMatchObject({
      status: 409,
      message: refusal(heldName, repo.name),
    });

    expect(await projectOfSession(free)).toBe(source);
    expect(await projectOfSession(held)).toBe(source);
  });

  it("names the first session in a repo by id", async () => {
    const { source, target } = await seedPair();
    const first = await seedSession(source);
    const second = await seedSession(source);
    const firstRepo = await adoptIntoRepo(source, first);
    await adoptIntoRepo(source, second);
    const firstName = await nameOfSession(first);

    await expect(
      moveEntities("session", [second, first], source, target, actorId)
    ).rejects.toMatchObject({
      message: refusal(firstName, firstRepo.name),
    });
  });

  it("refuses a track move whose session is in a repo, moving nothing", async () => {
    const { source, target } = await seedPair();
    const trackId = await seedTrack(source);
    const free = await seedSession(source, trackId);
    const held = await seedSession(source, trackId);
    const repo = await adoptIntoRepo(source, held);
    const heldName = await nameOfSession(held);

    await expect(
      moveTrackToProject(trackId, target, actorId)
    ).rejects.toMatchObject({
      status: 409,
      message: refusal(heldName, repo.name),
    });

    expect(await projectOfTrack(trackId)).toBe(source);
    expect(await projectOfSession(free)).toBe(source);
    expect(await projectOfSession(held)).toBe(source);
  });

  it("refuses a collection move that pulls in a track holding a repo session", async () => {
    const { source, target } = await seedPair();
    const collectionId = await seedCollection(source);
    const trackId = await seedTrack(source);
    const held = await seedSession(source, trackId);
    const repo = await adoptIntoRepo(source, held);
    await db.insert(collectionTracks).values({ collectionId, trackId });
    const heldName = await nameOfSession(held);

    await expect(
      moveCollectionToProject(collectionId, target, actorId)
    ).rejects.toMatchObject({
      status: 409,
      message: refusal(heldName, repo.name),
    });

    expect(await projectOfCollection(collectionId)).toBe(source);
    expect(await projectOfTrack(trackId)).toBe(source);
    expect(await projectOfSession(held)).toBe(source);
  });

  it("refuses the preview of such a move", async () => {
    const { source, target } = await seedPair();
    const trackId = await seedTrack(source);
    const held = await seedSession(source, trackId);
    await adoptIntoRepo(source, held);

    await expect(
      previewMove("track", [trackId], source, target, actorId)
    ).rejects.toMatchObject({ status: 409 });
  });

  it("still moves a session outside a repo, and a track none of whose sessions are in one", async () => {
    const { source, target } = await seedPair();
    const heldTrack = await seedTrack(source);
    const held = await seedSession(source, heldTrack);
    await adoptIntoRepo(source, held);

    const freeTrack = await seedTrack(source);
    const freeInTrack = await seedSession(source, freeTrack);
    const sibling = await seedSession(source, heldTrack);
    const lone = await seedSession(source);

    await moveSessionToProject(lone, target, actorId);
    await moveTrackToProject(freeTrack, target, actorId);
    // A sibling of a held session still moves on its own: it leaves its
    // track behind, and the track stays with the held session.
    await moveSessionToProject(sibling, target, actorId);

    expect(await projectOfSession(lone)).toBe(target);
    expect(await projectOfTrack(freeTrack)).toBe(target);
    expect(await projectOfSession(freeInTrack)).toBe(target);
    expect(await projectOfSession(sibling)).toBe(target);
    expect(await projectOfSession(held)).toBe(source);
    expect(await projectOfTrack(heldTrack)).toBe(source);
  });
});

describe("a move racing an adoption into a repo", () => {
  async function seedRepo(projectId: number) {
    const [repo] = await db
      .insert(repos)
      .values({ projectId, name: unique("Repo") })
      .returning({ id: repos.id, projectId: repos.projectId });
    return repo!;
  }

  const rowOf = async (id: number) =>
    (
      await db
        .select({ projectId: sessions.projectId, repoId: sessions.repoId })
        .from(sessions)
        .where(eq(sessions.id, id))
    )[0]!;

  /** What a promise rejected with, or null when it resolved. */
  const rejection = (promise: Promise<unknown>) =>
    promise.then(
      () => null,
      (error: unknown) => error
    );

  it("moves the session and refuses the adoption when the move locked it first", async () => {
    const { source, target } = await seedPair();
    const sessionId = await seedSession(source);
    const repo = await seedRepo(source);

    const move = await holdTransaction(async (tx) => {
      await tx
        .update(sessions)
        .set({ projectId: target })
        .where(eq(sessions.id, sessionId));
    });
    try {
      const adopted = rejection(
        adoptSet(repo, actorId, {
          ditSetId: unique("set"),
          fileName: "a.als",
          sessionId,
        })
      );
      await move.blocking();
      await move.commit();

      expect(await adopted).toMatchObject({ status: 404 });
    } finally {
      await move.commit();
    }
    expect(await rowOf(sessionId)).toEqual({ projectId: target, repoId: null });
    // The held update stands in for a move without remapping the priority, so
    // the row would block its source project's teardown.
    await db.delete(sessions).where(eq(sessions.id, sessionId));
  });

  it("adopts the session and refuses the move when the adoption committed first", async () => {
    const { source, target } = await seedPair();
    const sessionId = await seedSession(source);
    const repo = await seedRepo(source);

    const adoption = await holdTransaction(async (tx) => {
      await tx
        .update(sessions)
        .set({ repoId: repo.id, ditSetId: unique("set") })
        .where(eq(sessions.id, sessionId));
    });
    try {
      const moved = rejection(moveSessionToProject(sessionId, target, actorId));
      await adoption.blocking();
      await adoption.commit();

      expect(await moved).toMatchObject({ status: 409 });
    } finally {
      await adoption.commit();
    }
    expect(await rowOf(sessionId)).toEqual({
      projectId: source,
      repoId: repo.id,
    });
  });

  it("refuses a bulk move when an adoption of one of its sessions committed first", async () => {
    const { source, target } = await seedPair();
    const free = await seedSession(source);
    const sessionId = await seedSession(source);
    const repo = await seedRepo(source);

    const adoption = await holdTransaction(async (tx) => {
      await tx
        .update(sessions)
        .set({ repoId: repo.id, ditSetId: unique("set") })
        .where(eq(sessions.id, sessionId));
    });
    try {
      const moved = rejection(
        moveEntities("session", [free, sessionId], source, target, actorId)
      );
      await adoption.blocking();
      await adoption.commit();

      expect(await moved).toMatchObject({ status: 409 });
    } finally {
      await adoption.commit();
    }
    expect(await rowOf(free)).toEqual({ projectId: source, repoId: null });
    expect(await rowOf(sessionId)).toEqual({
      projectId: source,
      repoId: repo.id,
    });
  });
});

describe("a move racing a session written onto its track", () => {
  const rowOf = async (id: number) =>
    (
      await db
        .select({ projectId: sessions.projectId, trackId: sessions.trackId })
        .from(sessions)
        .where(eq(sessions.id, id))
    )[0];

  const sessionsOn = async (trackId: number) =>
    db
      .select({ id: sessions.id, projectId: sessions.projectId })
      .from(sessions)
      .where(eq(sessions.trackId, trackId))
      .orderBy(sessions.id);

  /** What a promise rejected with, or null when it resolved. */
  const rejection = (promise: Promise<unknown>) =>
    promise.then(
      () => null,
      (error: unknown) => error
    );

  /** Holds a session's row lock, so whoever locks it next queues behind it. */
  const lockingSession = (id: number) => async (tx: Tx) => {
    await tx
      .select({ id: sessions.id })
      .from(sessions)
      .where(eq(sessions.id, id))
      .for("update");
  };

  /**
   * Starts moving `trackId` and returns once the move has locked the track and
   * queued on `anchor`, one of the track's sessions a held transaction locks:
   * from then until `held` commits, the move holds the track against writers.
   */
  async function moveQueuedOn(trackId: number, anchor: number, target: number) {
    const held = await holdTransaction(lockingSession(anchor));
    try {
      const moved = rejection(moveTrackToProject(trackId, target, actorId));
      await held.blocking();
      return { held, moved };
    } catch (error) {
      await held.commit();
      throw error;
    }
  }

  const newSession = (projectId: number, trackId: number) => ({
    name: unique("Session"),
    daw: "Ableton" as const,
    projectId,
    trackId,
    main: false,
  });

  it("refuses a session created on the track while the move holds it", async () => {
    const { source, target } = await seedPair();
    const track = await seedTrack(source);
    const anchor = await seedSession(source, track);
    const { held, moved } = await moveQueuedOn(track, anchor, target);

    try {
      const created = rejection(createSession(newSession(source, track)));
      await held.blocking(2);
      await held.commit();

      expect(await moved).toBeNull();
      expect(await created).toMatchObject({ status: 404 });
    } finally {
      await held.commit();
    }
    expect(await sessionsOn(track)).toEqual([
      { id: anchor, projectId: target },
    ]);
  });

  it("moves a session created on the track before the move locked it", async () => {
    const { source, target } = await seedPair();
    const track = await seedTrack(source);
    const [main] = await db
      .update(sessions)
      .set({ main: true })
      .where(eq(sessions.id, await seedSession(source, track)))
      .returning({ id: sessions.id });

    // The create takes the track, then queues on the track's main, which it
    // has to clear; the move then queues on the track behind the create.
    const held = await holdTransaction(lockingSession(main!.id));
    let createdSession: Awaited<ReturnType<typeof createSession>>;
    try {
      // `main` is left unset so the project's default makes it the track's main.
      const fresh = { ...newSession(source, track), main: undefined };
      const created = withProjectPolicyForTest(
        source,
        { defaults: { newSessionMain: true } },
        () => createSession(fresh)
      );
      await held.blocking();
      const moved = rejection(moveTrackToProject(track, target, actorId));
      await held.blocking(2);
      await held.commit();

      createdSession = await created;
      expect(await moved).toBeNull();
    } finally {
      await held.commit();
    }
    expect(await sessionsOn(track)).toEqual([
      { id: main!.id, projectId: target },
      { id: createdSession.id, projectId: target },
    ]);
  });

  it("refuses re-linking a session onto the track while the move holds it", async () => {
    const { source, target } = await seedPair();
    const track = await seedTrack(source);
    const anchor = await seedSession(source, track);
    const elsewhere = await seedTrack(source);
    const session = await seedSession(source, elsewhere);
    const { held, moved } = await moveQueuedOn(track, anchor, target);

    try {
      const relinked = rejection(
        bulkMoveSessions(
          [{ sessionId: session, trackId: track, main: false }],
          source,
          actorId
        )
      );
      await held.blocking(2);
      await held.commit();

      expect(await moved).toBeNull();
      expect(await relinked).toMatchObject({ status: 404 });
    } finally {
      await held.commit();
    }
    expect(await rowOf(session)).toEqual({
      projectId: source,
      trackId: elsewhere,
    });
    expect(await sessionsOn(track)).toEqual([
      { id: anchor, projectId: target },
    ]);
  });

  it("moves a session re-linked onto the track before the move locked it", async () => {
    const { source, target } = await seedPair();
    const track = await seedTrack(source);
    const session = await seedSession(source, await seedTrack(source));

    // The re-link takes the track, then queues on the session it re-links;
    // the move then queues on the track behind the re-link.
    const held = await holdTransaction(lockingSession(session));
    try {
      const relinked = rejection(
        bulkMoveSessions(
          [{ sessionId: session, trackId: track, main: false }],
          source,
          actorId
        )
      );
      await held.blocking();
      const moved = rejection(moveTrackToProject(track, target, actorId));
      await held.blocking(2);
      await held.commit();

      expect(await relinked).toBeNull();
      expect(await moved).toBeNull();
    } finally {
      await held.commit();
    }
    expect(await rowOf(session)).toEqual({ projectId: target, trackId: track });
  });

  it("refuses re-linking one of the track's sessions away while the move holds it", async () => {
    const { source, target } = await seedPair();
    const track = await seedTrack(source);
    // Locked by the move before it queues on the anchor, which sorts after it.
    const session = await seedSession(source, track);
    const anchor = await seedSession(source, track);
    const elsewhere = await seedTrack(source);
    const { held, moved } = await moveQueuedOn(track, anchor, target);

    try {
      const relinked = rejection(
        bulkMoveSessions(
          [{ sessionId: session, trackId: elsewhere, main: false }],
          source,
          actorId
        )
      );
      await held.blocking(2);
      await held.commit();

      expect(await moved).toBeNull();
      expect(await relinked).toMatchObject({ status: 404 });
    } finally {
      await held.commit();
    }
    expect(await rowOf(session)).toEqual({ projectId: target, trackId: track });
  });

  it("refuses patching a session onto the track while the move holds it", async () => {
    const { source, target } = await seedPair();
    const track = await seedTrack(source);
    const anchor = await seedSession(source, track);
    const session = await seedSession(source);
    const { held, moved } = await moveQueuedOn(track, anchor, target);

    try {
      const patched = rejection(updateSession(session, { trackId: track }));
      await held.blocking(2);
      await held.commit();

      expect(await moved).toBeNull();
      expect(await patched).toMatchObject({ status: 404 });
    } finally {
      await held.commit();
    }
    expect(await rowOf(session)).toEqual({ projectId: source, trackId: null });
  });

  it("refuses patching one of the track's sessions onto another track while the move holds it", async () => {
    const { source, target } = await seedPair();
    const track = await seedTrack(source);
    const session = await seedSession(source, track);
    const anchor = await seedSession(source, track);
    const elsewhere = await seedTrack(source);
    const { held, moved } = await moveQueuedOn(track, anchor, target);

    try {
      const patched = rejection(updateSession(session, { trackId: elsewhere }));
      await held.blocking(2);
      await held.commit();

      expect(await moved).toBeNull();
      expect(await patched).toMatchObject({ status: 404 });
    } finally {
      await held.commit();
    }
    expect(await rowOf(session)).toEqual({ projectId: target, trackId: track });
  });

  it("refuses bulk-patching sessions onto the track while the move holds it", async () => {
    const { source, target } = await seedPair();
    const track = await seedTrack(source);
    const anchor = await seedSession(source, track);
    const session = await seedSession(source);
    const { held, moved } = await moveQueuedOn(track, anchor, target);

    try {
      const patched = rejection(
        bulkUpdateSessions(
          source,
          { ids: [session] },
          { trackId: track },
          actorId
        )
      );
      await held.blocking(2);
      await held.commit();

      expect(await moved).toBeNull();
      expect(await patched).toMatchObject({ status: 404 });
    } finally {
      await held.commit();
    }
    expect(await rowOf(session)).toEqual({ projectId: source, trackId: null });
  });

  it("refuses a second move of the track that queued behind the first", async () => {
    const { source, target } = await seedPair();
    const other = await seedProject("Move Other");
    const track = await seedTrack(source);
    const anchor = await seedSession(source, track);
    const first = await moveQueuedOn(track, anchor, target);

    try {
      const second = rejection(moveTrackToProject(track, other, actorId));
      await first.held.blocking(2);
      await first.held.commit();

      expect(await first.moved).toBeNull();
      expect(await second).toMatchObject({ status: 404 });
    } finally {
      await first.held.commit();
    }
    expect(await projectOfTrack(track)).toBe(target);
    expect(await sessionsOn(track)).toEqual([
      { id: anchor, projectId: target },
    ]);
  });

  it("refuses a second move of a session that queued behind the first", async () => {
    const { source, target } = await seedPair();
    const other = await seedProject("Move Other");
    const session = await seedSession(source);
    // Both moves queue on the held session, the second behind the first.
    const held = await holdTransaction(lockingSession(session));
    try {
      const moved = rejection(moveSessionToProject(session, target, actorId));
      await held.blocking();
      const second = rejection(moveSessionToProject(session, other, actorId));
      await held.blocking(2);
      await held.commit();

      expect(await moved).toBeNull();
      expect(await second).toMatchObject({ status: 404 });
    } finally {
      await held.commit();
    }
    expect(await rowOf(session)).toEqual({ projectId: target, trackId: null });
  });

  it("refuses a second move of a trackless collection that queued behind the first", async () => {
    const { source, target } = await seedPair();
    const other = await seedProject("Move Other");
    const collection = await seedCollection(source);
    // Both moves queue on the held collection, the second behind the first.
    const held = await holdTransaction(async (tx) => {
      await tx
        .select({ id: collections.id })
        .from(collections)
        .where(eq(collections.id, collection))
        .for("update");
    });
    try {
      const moved = rejection(
        moveCollectionToProject(collection, target, actorId)
      );
      await held.blocking();
      const second = rejection(
        moveCollectionToProject(collection, other, actorId)
      );
      await held.blocking(2);
      await held.commit();

      expect(await moved).toBeNull();
      expect(await second).toMatchObject({ status: 404 });
    } finally {
      await held.commit();
    }
    const [row] = await db
      .select({ projectId: collections.projectId })
      .from(collections)
      .where(eq(collections.id, collection));
    expect(row?.projectId).toBe(target);
  });

  it("records only its own change when a bulk patch waits out a lock on its track", async () => {
    const { source } = await seedPair();
    const track = await seedTrack(source);
    const session = await seedSession(source);
    // Stands in for a move or move preview that holds the track and then
    // leaves it in the project.
    const held = await holdTransaction(async (tx) => {
      await tx
        .select({ id: tracks.id })
        .from(tracks)
        .where(eq(tracks.id, track))
        .for("no key update");
    });

    try {
      const patched = rejection(
        bulkUpdateSessions(
          source,
          { ids: [session] },
          { trackId: track },
          actorId
        )
      );
      await held.blocking();
      // Another write lands on the session while the bulk patch waits.
      await updateSession(session, { name: unique("Renamed") });
      await held.commit();

      expect(await patched).toBeNull();
    } finally {
      await held.commit();
    }
    const recorded = await db
      .select({ changes: activity.changes })
      .from(activity)
      .where(
        and(eq(activity.entityType, "session"), eq(activity.entityId, session))
      );
    expect(recorded.map((row) => Object.keys(row.changes ?? {}))).toEqual([
      ["trackId"],
    ]);
  });

  it("lets a custom-field write on the track through while the move holds it", async () => {
    const { source, target } = await seedPair();
    const track = await seedTrack(source);
    const anchor = await seedSession(source, track);
    const [filled, empty] = await db
      .insert(customFields)
      .values(
        ["Filled", "Empty"].map((name, rank) => ({
          projectId: source,
          kind: "track" as const,
          name: unique(name),
          type: "text" as const,
          options: [],
          rank,
        }))
      )
      .returning({ id: customFields.id });
    await db
      .insert(customFieldValues)
      .values({ fieldId: filled!.id, trackId: track, textValue: "old" });
    const move = await moveQueuedOn(track, anchor, target);

    try {
      // The write locks the value it updates, then inserts one whose foreign-key
      // check takes the track; the move later drops the updated value. Were the
      // track locked against that check, each would wait on the other.
      const written = rejection(
        setValues("track", source, [track], {
          [fieldKey(filled!.id)]: "new",
          [fieldKey(empty!.id)]: "added",
        })
      );
      const queued = move.held.blocking(2);
      queued.catch(() => {});
      await Promise.race([written, queued]);
      await move.held.commit();

      expect(await written).toBeNull();
      expect(await move.moved).toBeNull();
    } finally {
      await move.held.commit();
    }
    expect(await rowOf(anchor)).toEqual({ projectId: target, trackId: track });
  });
});

describe("remapping a moved entity's custom values", () => {
  async function seedField(
    projectId: number,
    field: {
      kind?: "track" | "collection";
      name: string;
      type: CustomField["type"];
      options?: { id: string; label: string }[];
    }
  ): Promise<CustomField> {
    const [row] = await db
      .insert(customFields)
      .values({
        projectId,
        kind: field.kind ?? "track",
        name: field.name,
        type: field.type,
        options: field.options ?? [],
        rank: 0,
      })
      .returning();
    return row!;
  }

  const valuesOf = (owner: { trackId?: number; collectionId?: number }) =>
    db
      .select({
        fieldId: customFieldValues.fieldId,
        numberValue: customFieldValues.numberValue,
        optionValue: customFieldValues.optionValue,
        textValue: customFieldValues.textValue,
      })
      .from(customFieldValues)
      .where(
        owner.trackId != null
          ? eq(customFieldValues.trackId, owner.trackId)
          : eq(customFieldValues.collectionId, owner.collectionId!)
      );

  it("carries values onto the target's field of the same name and type, and reports the rest", async () => {
    const { source, target } = await seedPair();
    const tempo = await seedField(source, { name: "Tempo", type: "number" });
    const mood = await seedField(source, {
      name: "Mood",
      type: "select",
      options: [
        { id: "s-happy", label: "Happy" },
        { id: "s-sad", label: "Sad" },
      ],
    });
    const notes = await seedField(source, { name: "Notes", type: "text" });
    const released = await seedField(source, {
      name: "Released",
      type: "checkbox",
    });
    const targetTempo = await seedField(target, {
      name: "Tempo",
      type: "number",
    });
    const targetMood = await seedField(target, {
      name: "Mood",
      type: "select",
      options: [{ id: "t-happy", label: "Happy" }],
    });
    // The same name as another type is no match.
    await seedField(target, { name: "Released", type: "text" });
    // The same name on the other kind is no match either.
    await seedField(target, {
      kind: "collection",
      name: "Notes",
      type: "text",
    });

    const happy = await seedTrack(source, "Happy");
    const sad = await seedTrack(source, "Sad");
    await db.insert(customFieldValues).values([
      { fieldId: tempo.id, trackId: happy, numberValue: 120 },
      { fieldId: mood.id, trackId: happy, optionValue: "s-happy" },
      { fieldId: notes.id, trackId: happy, textValue: "keep?" },
      { fieldId: released.id, trackId: happy, boolValue: true },
      { fieldId: mood.id, trackId: sad, optionValue: "s-sad" },
    ]);

    const preview = await previewMove(
      "track",
      [happy, sad],
      source,
      target,
      actorId
    );
    // The preview writes nothing.
    expect(await valuesOf({ trackId: happy })).toHaveLength(4);

    const { droppedFields } = await moveEntities(
      "track",
      [happy, sad],
      source,
      target,
      actorId
    );
    const expected: DroppedField[] = [
      {
        fieldId: mood.id,
        kind: "track",
        name: "Mood",
        type: "select",
        count: 1,
      },
      {
        fieldId: notes.id,
        kind: "track",
        name: "Notes",
        type: "text",
        count: 1,
      },
      {
        fieldId: released.id,
        kind: "track",
        name: "Released",
        type: "checkbox",
        count: 1,
      },
    ];
    expect(sortById(droppedFields)).toEqual(sortById(expected));
    expect(sortById(preview)).toEqual(sortById(expected));

    expect(await valuesOf({ trackId: happy })).toEqual(
      expect.arrayContaining([
        {
          fieldId: targetTempo.id,
          numberValue: 120,
          optionValue: null,
          textValue: null,
        },
        {
          fieldId: targetMood.id,
          numberValue: null,
          optionValue: "t-happy",
          textValue: null,
        },
      ])
    );
    expect(await valuesOf({ trackId: happy })).toHaveLength(2);
    expect(await valuesOf({ trackId: sad })).toEqual([]);
  });

  it("carries the values of the tracks a collection takes with it, and leaves a shared track's alone", async () => {
    const { source, target } = await seedPair();
    const format = await seedField(source, {
      kind: "collection",
      name: "Format",
      type: "text",
    });
    const bpm = await seedField(source, { name: "BPM", type: "number" });
    const lost = await seedField(source, { name: "Lost", type: "url" });
    const targetFormat = await seedField(target, {
      kind: "collection",
      name: "Format",
      type: "text",
    });
    const targetBpm = await seedField(target, { name: "BPM", type: "number" });

    const collection = await seedCollection(source);
    const other = await seedCollection(source);
    const exclusive = await seedTrack(source, "Exclusive");
    const shared = await seedTrack(source, "Shared");
    await db.insert(collectionTracks).values([
      { collectionId: collection, trackId: exclusive, trackNumber: 1 },
      { collectionId: collection, trackId: shared, trackNumber: 2 },
      { collectionId: other, trackId: shared, trackNumber: 1 },
    ]);
    await db.insert(customFieldValues).values([
      { fieldId: format.id, collectionId: collection, textValue: "Vinyl" },
      { fieldId: bpm.id, trackId: exclusive, numberValue: 98 },
      { fieldId: lost.id, trackId: exclusive, urlValue: "https://x.test" },
      { fieldId: bpm.id, trackId: shared, numberValue: 120 },
      { fieldId: lost.id, trackId: shared, urlValue: "https://y.test" },
    ]);

    const preview = await previewMove(
      "collection",
      [collection],
      source,
      target,
      actorId
    );
    const moved = await moveCollectionToProject(collection, target, actorId);

    const expected: DroppedField[] = [
      { fieldId: lost.id, kind: "track", name: "Lost", type: "url", count: 1 },
    ];
    expect(preview).toEqual(expected);
    expect(moved.droppedFields).toEqual(expected);
    expect(await valuesOf({ collectionId: collection })).toEqual([
      {
        fieldId: targetFormat.id,
        numberValue: null,
        optionValue: null,
        textValue: "Vinyl",
      },
    ]);
    expect(await valuesOf({ trackId: exclusive })).toEqual([
      {
        fieldId: targetBpm.id,
        numberValue: 98,
        optionValue: null,
        textValue: null,
      },
    ]);
    // The shared track stays in the source project with both of its values.
    expect(await projectOfTrack(shared)).toBe(source);
    expect(
      (await valuesOf({ trackId: shared })).map((row) => row.fieldId).sort()
    ).toEqual([bpm.id, lost.id].sort());
  });

  it("previews and reports nothing for a session, which has no fields", async () => {
    const { source, target } = await seedPair();
    const sessionId = await seedSession(source);
    expect(
      await previewMove("session", [sessionId], source, target, actorId)
    ).toEqual([]);
    const moved = await moveSessionToProject(sessionId, target, actorId);
    expect(moved.droppedFields).toEqual([]);
  });

  it("refuses a preview the move itself would refuse", async () => {
    const { source } = await seedPair();
    const viewerOnly = await seedViewerOnlyProject("Preview viewer");
    const trackId = await seedTrack(source);
    await expect(
      previewMove("track", [trackId], source, viewerOnly, actorId)
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      previewMove("track", [trackId], source, source, actorId)
    ).rejects.toMatchObject({ status: 400 });
  });
});

function sortById<T extends { fieldId: number }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => a.fieldId - b.fieldId);
}

describe("cross-project move invariants (server-db-and-queries-07)", () => {
  it("closes version gaps, re-elects primary, and deletes polymorphic track_audio comments when shared audios are dropped", async () => {
    const { source, target } = await seedPair();
    const movingTrack = await seedTrack(source, "Moving Track");
    const stayingTrack = await seedTrack(source, "Staying Track");

    const [sharedAsset] = await db
      .insert(assets)
      .values({
        name: "shared.wav",
        type: "audio/wav",
        size: 100,
        assetPath: newStorageKey("assets", "wav"),
        projectId: source,
      })
      .returning({ id: assets.id });
    const [exclusiveAsset] = await db
      .insert(assets)
      .values({
        name: "exclusive.wav",
        type: "audio/wav",
        size: 100,
        assetPath: newStorageKey("assets", "wav"),
        projectId: source,
      })
      .returning({ id: assets.id });

    // Shared asset stays in source because stayingTrack also references it.
    await db.insert(trackAudios).values({
      trackId: stayingTrack,
      assetId: sharedAsset!.id,
      version: 1,
      isPrimary: true,
    });
    const [droppedPrimary] = await db
      .insert(trackAudios)
      .values({
        trackId: movingTrack,
        assetId: sharedAsset!.id,
        version: 1,
        isPrimary: true,
      })
      .returning({ id: trackAudios.id });
    const [survivingAudio] = await db
      .insert(trackAudios)
      .values({
        trackId: movingTrack,
        assetId: exclusiveAsset!.id,
        version: 2,
        isPrimary: false,
      })
      .returning({ id: trackAudios.id });

    // Polymorphic comments on both the dropped audio and the surviving audio.
    await db.insert(comments).values([
      {
        targetType: "track_audio",
        targetId: droppedPrimary!.id,
        projectId: source,
        userId: actorId,
        content: "Comment on dropped shared audio",
      },
      {
        targetType: "track_audio",
        targetId: survivingAudio!.id,
        projectId: source,
        userId: actorId,
        content: "Comment on surviving audio",
      },
    ]);

    await moveTrackToProject(movingTrack, target, actorId);

    // Remaining audio is resequenced to version 1 and re-elected primary.
    const remaining = await db
      .select({
        id: trackAudios.id,
        version: trackAudios.version,
        isPrimary: trackAudios.isPrimary,
      })
      .from(trackAudios)
      .where(eq(trackAudios.trackId, movingTrack));
    expect(remaining).toEqual([
      { id: survivingAudio!.id, version: 1, isPrimary: true },
    ]);

    // Dropped audio's comment is deleted; surviving audio's comment is rehomed to target.
    const droppedComments = await db
      .select({ id: comments.id })
      .from(comments)
      .where(
        and(
          eq(comments.targetType, "track_audio"),
          eq(comments.targetId, droppedPrimary!.id)
        )
      );
    expect(droppedComments).toEqual([]);

    const survivingComments = await db
      .select({ projectId: comments.projectId })
      .from(comments)
      .where(
        and(
          eq(comments.targetType, "track_audio"),
          eq(comments.targetId, survivingAudio!.id)
        )
      );
    expect(survivingComments).toEqual([{ projectId: target }]);
  });

  it("re-scopes exclusive cover images and clones shared cover images into the target project", async () => {
    const { source, target } = await seedPair();
    const exclusiveTrack = await seedTrack(source, "Exclusive Cover Track");
    const sharedMovingTrack = await seedTrack(source, "Shared Cover Moving");
    const sharedStayingTrack = await seedTrack(source, "Shared Cover Staying");

    const exclusiveKey = newStorageKey("images", "jpeg");
    const sharedKey = newStorageKey("images", "jpeg");
    const sharedBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
    await storeBytes(sharedKey, sharedBytes, "image/jpeg");

    const clonedKeysToClean: string[] = [];
    try {
      const [exclusiveImg] = await db
        .insert(images)
        .values({
          name: "exclusive.jpeg",
          type: "image/jpeg",
          size: 200,
          assetPath: exclusiveKey,
          createdByUser: actorId,
          projectId: source,
          scope: "project",
        })
        .returning({ id: images.id });
      const [sharedImg] = await db
        .insert(images)
        .values({
          name: "shared.jpeg",
          type: "image/jpeg",
          size: sharedBytes.byteLength,
          assetPath: sharedKey,
          createdByUser: actorId,
          projectId: source,
          scope: "project",
        })
        .returning({ id: images.id });

      await db
        .update(tracks)
        .set({ image: exclusiveKey })
        .where(eq(tracks.id, exclusiveTrack));
      await db
        .update(tracks)
        .set({ image: sharedKey })
        .where(inArray(tracks.id, [sharedMovingTrack, sharedStayingTrack]));

      await moveTrackToProject(exclusiveTrack, target, actorId);
      await moveTrackToProject(sharedMovingTrack, target, actorId);

      // Exclusive image re-scoped in place to target.
      const [movedExclusiveImg] = await db
        .select({ projectId: images.projectId, assetPath: images.assetPath })
        .from(images)
        .where(eq(images.id, exclusiveImg!.id));
      expect(movedExclusiveImg).toEqual({
        projectId: target,
        assetPath: exclusiveKey,
      });

      // Shared image stays in source for stayingTrack; movingTrack gets a target-scoped clone.
      const [stayingSharedImg] = await db
        .select({ projectId: images.projectId })
        .from(images)
        .where(eq(images.id, sharedImg!.id));
      expect(stayingSharedImg?.projectId).toBe(source);

      const [movedSharedRow] = await db
        .select({ image: tracks.image })
        .from(tracks)
        .where(eq(tracks.id, sharedMovingTrack));
      expect(movedSharedRow?.image).not.toBeNull();
      expect(movedSharedRow?.image).not.toBe(sharedKey);
      clonedKeysToClean.push(movedSharedRow!.image!);

      const [clonedImg] = await db
        .select({ projectId: images.projectId, size: images.size })
        .from(images)
        .where(eq(images.assetPath, movedSharedRow!.image!));
      expect(clonedImg).toEqual({
        projectId: target,
        size: sharedBytes.byteLength,
      });
      expect(await storedFileExists(movedSharedRow!.image!)).toBe(true);
      expect(await readStoredBytes(movedSharedRow!.image!)).toEqual(
        sharedBytes
      );
    } finally {
      await removeStoredFile(sharedKey);
      for (const k of clonedKeysToClean) await removeStoredFile(k);
    }
  });

  it("clears colliding session localFilepath before rehoming so dedupe_filepaths never crashes", async () => {
    const { source, target } = await seedPair();
    const filepath = `/sets/${unique("collide")}.als`;
    const targetSession = await seedSession(target);
    await db
      .update(sessions)
      .set({ localFilepath: filepath })
      .where(eq(sessions.id, targetSession));

    const movingSession = await seedSession(source);
    await db
      .update(sessions)
      .set({ localFilepath: filepath })
      .where(eq(sessions.id, movingSession));

    await moveSessionToProject(movingSession, target, actorId);

    const [moved] = await db
      .select({
        projectId: sessions.projectId,
        localFilepath: sessions.localFilepath,
      })
      .from(sessions)
      .where(eq(sessions.id, movingSession));
    expect(moved).toEqual({ projectId: target, localFilepath: null });

    const [kept] = await db
      .select({ localFilepath: sessions.localFilepath })
      .from(sessions)
      .where(eq(sessions.id, targetSession));
    expect(kept?.localFilepath).toBe(filepath);
  });

  it("enforces target project storage cap before committing a move", async () => {
    const { source, target } = await seedPair();
    const trackId = await seedTrack(source, "Too Big Track");
    const bigBytes = 2 * 1024 * 1024; // 2 MiB
    const [asset] = await db
      .insert(assets)
      .values({
        name: "big.wav",
        type: "audio/wav",
        size: bigBytes,
        assetPath: newStorageKey("assets", "wav"),
        projectId: source,
      })
      .returning({ id: assets.id });
    await db.insert(trackAudios).values({
      trackId,
      assetId: asset!.id,
      version: 1,
      isPrimary: true,
    });

    await withProjectPolicyForTest(
      target,
      { audio: { storageCapGb: 1 / 1024 } }, // 1 MiB cap
      async () => {
        await expect(
          moveTrackToProject(trackId, target, actorId)
        ).rejects.toMatchObject({ status: 413, code: "storage_limit" });
      }
    );

    // Track and asset stayed in source project.
    expect(await projectOfTrack(trackId)).toBe(source);
    const [assetRow] = await db
      .select({ projectId: assets.projectId })
      .from(assets)
      .where(eq(assets.id, asset!.id));
    expect(assetRow?.projectId).toBe(source);
  });

  it("handles concurrent moves creating the same target label without 23505 conflicts", async () => {
    const { source, target } = await seedPair();
    const labelName = unique("SharedLabel");
    const [srcLabel] = await db
      .insert(labels)
      .values({ projectId: source, name: labelName, colourHex: "#123456" })
      .returning({ id: labels.id });

    const t1 = await seedTrack(source, "Concurrent Label 1");
    const t2 = await seedTrack(source, "Concurrent Label 2");
    await db.insert(entityLabels).values([
      { labelId: srcLabel!.id, entityType: "track", entityId: t1 },
      { labelId: srcLabel!.id, entityType: "track", entityId: t2 },
    ]);

    await Promise.all([
      moveTrackToProject(t1, target, actorId),
      moveTrackToProject(t2, target, actorId),
    ]);

    const targetLabels = await db
      .select({ id: labels.id })
      .from(labels)
      .where(and(eq(labels.projectId, target), eq(labels.name, labelName)));
    expect(targetLabels).toHaveLength(1);

    const linked = await db
      .select({ entityId: entityLabels.entityId })
      .from(entityLabels)
      .where(
        and(
          eq(entityLabels.labelId, targetLabels[0]!.id),
          eq(entityLabels.entityType, "track")
        )
      );
    expect(linked.map((r) => r.entityId).sort((a, b) => a - b)).toEqual(
      [t1, t2].sort((a, b) => a - b)
    );
  });
});

describe("pre-staging shared cover image clones outside the move transaction", () => {
  function wrapStorageBackend(
    overrides: Partial<StorageBackend>
  ): StorageBackend {
    const base = storageBackend();
    return {
      kind: base.kind,
      exists: (key) => base.exists(key),
      stat: (key) => base.stat(key),
      readBytes: (key) => base.readBytes(key),
      readStream: (key, range) => base.readStream(key, range),
      putBytes: (key, bytes, ct) => base.putBytes(key, bytes, ct),
      putFromFile: (key, path, ct) => base.putFromFile(key, path, ct),
      putObjects: (files) => base.putObjects(files),
      remove: (key) => base.remove(key),
      listEntries: () => base.listEntries(),
      withLocalFile: (key, fn) => base.withLocalFile(key, fn),
      ...overrides,
    };
  }

  function spyTransactions() {
    const orig = db.transaction.bind(db);
    let depth = 0;
    let count = 0;
    (db as { transaction: typeof db.transaction }).transaction = (async (
      ...args: Parameters<typeof db.transaction>
    ) => {
      count++;
      depth++;
      try {
        return await orig(...args);
      } finally {
        depth--;
      }
    }) as typeof db.transaction;
    return {
      get active() {
        return depth > 0;
      },
      get count() {
        return count;
      },
      restore() {
        (db as { transaction: typeof db.transaction }).transaction = orig;
      },
    };
  }

  it("executes zero storage calls inside db.transaction and bounds pre-staging concurrency", async () => {
    const { source, target } = await seedPair();
    const imageCount = OBJECT_READ_CONCURRENCY + 2;
    const movingTrackIds: number[] = [];
    const sourceKeys: string[] = [];
    const payload = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 9, 8, 7, 6]);

    for (let i = 0; i < imageCount; i++) {
      const key = newStorageKey("images", "jpeg");
      sourceKeys.push(key);
      await storeBytes(key, payload, "image/jpeg");
      await db.insert(images).values({
        name: `shared-${i}.jpeg`,
        type: "image/jpeg",
        size: payload.byteLength,
        assetPath: key,
        createdByUser: actorId,
        projectId: source,
        scope: "project",
      });
      const moving = await seedTrack(source, `Moving ${i}`);
      const staying = await seedTrack(source, `Staying ${i}`);
      await db
        .update(tracks)
        .set({ image: key })
        .where(inArray(tracks.id, [moving, staying]));
      movingTrackIds.push(moving);
    }

    const txSpy = spyTransactions();
    const base = storageBackend();
    let storageCallsInTx = 0;
    let inFlight = 0;
    let maxInFlight = 0;
    let releaseBarrier!: () => void;
    const barrier = new Promise<void>((resolve) => {
      releaseBarrier = resolve;
    });
    const writtenKeys: string[] = [];

    setStorageBackend(
      wrapStorageBackend({
        exists: async (key) => {
          if (txSpy.active) storageCallsInTx++;
          inFlight++;
          maxInFlight = Math.max(maxInFlight, inFlight);
          if (inFlight >= 2) releaseBarrier();
          await barrier;
          try {
            return await base.exists(key);
          } finally {
            inFlight--;
          }
        },
        readBytes: async (key) => {
          if (txSpy.active) storageCallsInTx++;
          return base.readBytes(key);
        },
        putBytes: async (key, bytes, ct) => {
          if (txSpy.active) storageCallsInTx++;
          writtenKeys.push(key);
          return base.putBytes(key, bytes, ct);
        },
      })
    );

    try {
      await moveEntities("track", movingTrackIds, source, target, actorId);

      expect(storageCallsInTx).toBe(0);
      expect(txSpy.count).toBe(1);
      expect(maxInFlight).toBeGreaterThan(1);
      expect(maxInFlight).toBeLessThanOrEqual(OBJECT_READ_CONCURRENCY);
      expect(writtenKeys).toHaveLength(imageCount);

      const movedRows = await db
        .select({
          id: tracks.id,
          projectId: tracks.projectId,
          image: tracks.image,
        })
        .from(tracks)
        .where(inArray(tracks.id, movingTrackIds));
      for (const row of movedRows) {
        expect(row.projectId).toBe(target);
        expect(row.image).not.toBeNull();
        expect(sourceKeys).not.toContain(row.image!);
        expect(await readStoredBytes(row.image!)).toEqual(payload);
      }
    } finally {
      setStorageBackend(null);
      txSpy.restore();
      for (const k of [...sourceKeys, ...writtenKeys]) {
        await removeStoredFile(k);
      }
    }
  });

  it("removes every pre-staged clone when db.transaction rolls back", async () => {
    const { source, target } = await seedPair();
    const moving = await seedTrack(source, "Quota Failing Moving");
    const staying = await seedTrack(source, "Quota Failing Staying");

    const sharedKey = newStorageKey("images", "jpeg");
    const sharedBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 4, 3, 2, 1]);
    await storeBytes(sharedKey, sharedBytes, "image/jpeg");

    await db.insert(images).values({
      name: "rollback-shared.jpeg",
      type: "image/jpeg",
      size: sharedBytes.byteLength,
      assetPath: sharedKey,
      createdByUser: actorId,
      projectId: source,
      scope: "project",
    });
    await db
      .update(tracks)
      .set({ image: sharedKey })
      .where(inArray(tracks.id, [moving, staying]));

    const bigBytes = 2 * 1024 * 1024;
    const [asset] = await db
      .insert(assets)
      .values({
        name: "too-big.wav",
        type: "audio/wav",
        size: bigBytes,
        assetPath: newStorageKey("assets", "wav"),
        projectId: source,
      })
      .returning({ id: assets.id });
    await db.insert(trackAudios).values({
      trackId: moving,
      assetId: asset!.id,
      version: 1,
      isPrimary: true,
    });

    const base = storageBackend();
    const stagedKeys: string[] = [];
    setStorageBackend(
      wrapStorageBackend({
        putBytes: async (key, bytes, ct) => {
          stagedKeys.push(key);
          return base.putBytes(key, bytes, ct);
        },
      })
    );

    try {
      await withProjectPolicyForTest(
        target,
        { audio: { storageCapGb: 1 / 1024 } },
        async () => {
          await expect(
            moveEntities("track", [moving], source, target, actorId)
          ).rejects.toMatchObject({ status: 413, code: "storage_limit" });
        }
      );

      expect(stagedKeys).toHaveLength(1);
      expect(await storedFileExists(stagedKeys[0]!)).toBe(false);
      expect(await storedFileExists(sharedKey)).toBe(true);
    } finally {
      setStorageBackend(null);
      await removeStoredFile(sharedKey);
      for (const k of stagedKeys) await removeStoredFile(k);
    }
  });

  it("removes unused pre-staged clones after commit when an image becomes exclusive before locking", async () => {
    const { source, target } = await seedPair();
    const moving = await seedTrack(source, "Becomes Exclusive Moving");
    const staying = await seedTrack(source, "Becomes Exclusive Staying");

    const sharedKey = newStorageKey("images", "jpeg");
    const sharedBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 7, 7, 7, 7]);
    await storeBytes(sharedKey, sharedBytes, "image/jpeg");

    const [imgRow] = await db
      .insert(images)
      .values({
        name: "becomes-exclusive.jpeg",
        type: "image/jpeg",
        size: sharedBytes.byteLength,
        assetPath: sharedKey,
        createdByUser: actorId,
        projectId: source,
        scope: "project",
      })
      .returning({ id: images.id });
    await db
      .update(tracks)
      .set({ image: sharedKey })
      .where(inArray(tracks.id, [moving, staying]));

    const txSpy = spyTransactions();
    const base = storageBackend();
    let storageCallsInTx = 0;
    const stagedKeys: string[] = [];

    setStorageBackend(
      wrapStorageBackend({
        exists: async (key) => {
          if (txSpy.active) storageCallsInTx++;
          return base.exists(key);
        },
        readBytes: async (key) => {
          if (txSpy.active) storageCallsInTx++;
          return base.readBytes(key);
        },
        putBytes: async (key, bytes, ct) => {
          if (txSpy.active) storageCallsInTx++;
          stagedKeys.push(key);
          await base.putBytes(key, bytes, ct);
          // Clear the staying track's reference before the move transaction locks rows.
          await db
            .update(tracks)
            .set({ image: null })
            .where(eq(tracks.id, staying));
        },
      })
    );

    try {
      await moveEntities("track", [moving], source, target, actorId);

      expect(storageCallsInTx).toBe(0);
      expect(stagedKeys).toHaveLength(1);
      // Unused pre-staged clone was cleaned up after commit.
      expect(await storedFileExists(stagedKeys[0]!)).toBe(false);

      // Original image was re-scoped in place to target.
      const [rescoped] = await db
        .select({ projectId: images.projectId, assetPath: images.assetPath })
        .from(images)
        .where(eq(images.id, imgRow!.id));
      expect(rescoped).toEqual({ projectId: target, assetPath: sharedKey });

      const [movedTrack] = await db
        .select({ image: tracks.image, projectId: tracks.projectId })
        .from(tracks)
        .where(eq(tracks.id, moving));
      expect(movedTrack).toEqual({ projectId: target, image: sharedKey });
    } finally {
      setStorageBackend(null);
      txSpy.restore();
      await removeStoredFile(sharedKey);
      for (const k of stagedKeys) await removeStoredFile(k);
    }
  });

  it("stages newly shared cover images outside the transaction and retries cleanly", async () => {
    const { source, target } = await seedPair();
    const moving = await seedTrack(source, "Newly Shared Moving");
    const staying = await seedTrack(source, "Newly Shared Staying");

    const sharedKey = newStorageKey("images", "jpeg");
    const sharedBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 5, 6, 7, 8]);
    await storeBytes(sharedKey, sharedBytes, "image/jpeg");

    await db.insert(images).values({
      name: "newly-shared.jpeg",
      type: "image/jpeg",
      size: sharedBytes.byteLength,
      assetPath: sharedKey,
      createdByUser: actorId,
      projectId: source,
      scope: "project",
    });
    await db
      .update(tracks)
      .set({ image: sharedKey })
      .where(eq(tracks.id, staying));

    const held = await holdTransaction(async (tx) => {
      await tx
        .select({ id: tracks.id })
        .from(tracks)
        .where(eq(tracks.id, moving))
        .for("no key update");
    });

    const txSpy = spyTransactions();
    const base = storageBackend();
    let storageCallsInTx = 0;
    const stagedKeys: string[] = [];

    setStorageBackend(
      wrapStorageBackend({
        exists: async (key) => {
          if (txSpy.active) storageCallsInTx++;
          return base.exists(key);
        },
        readBytes: async (key) => {
          if (txSpy.active) storageCallsInTx++;
          return base.readBytes(key);
        },
        putBytes: async (key, bytes, ct) => {
          if (txSpy.active) storageCallsInTx++;
          stagedKeys.push(key);
          return base.putBytes(key, bytes, ct);
        },
      })
    );

    try {
      const movePromise = moveEntities(
        "track",
        [moving],
        source,
        target,
        actorId
      );
      await held.blocking();
      // Assign the shared cover image while the move waits on the track lock,
      // after the move's read-only pre-plan already ran.
      await held.commit(async (tx) => {
        await tx
          .update(tracks)
          .set({ image: sharedKey })
          .where(eq(tracks.id, moving));
      });

      await movePromise;

      expect(storageCallsInTx).toBe(0);
      expect(txSpy.count).toBe(2);
      expect(stagedKeys).toHaveLength(1);

      const [movedTrack] = await db
        .select({ projectId: tracks.projectId, image: tracks.image })
        .from(tracks)
        .where(eq(tracks.id, moving));
      expect(movedTrack).toEqual({
        projectId: target,
        image: stagedKeys[0]!,
      });
      expect(await readStoredBytes(stagedKeys[0]!)).toEqual(sharedBytes);
    } finally {
      await held.commit();
      setStorageBackend(null);
      txSpy.restore();
      await removeStoredFile(sharedKey);
      for (const k of stagedKeys) await removeStoredFile(k);
    }
  });

  it("preserves missing-file behavior when a shared cover image file is absent in storage", async () => {
    const { source, target } = await seedPair();
    const moving = await seedTrack(source, "Missing File Moving");
    const staying = await seedTrack(source, "Missing File Staying");

    const missingKey = newStorageKey("images", "png");
    await db.insert(images).values({
      name: "ghost.png",
      type: "image/png",
      size: 123,
      assetPath: missingKey,
      createdByUser: actorId,
      projectId: source,
      scope: "project",
    });
    await db
      .update(tracks)
      .set({ image: missingKey })
      .where(inArray(tracks.id, [moving, staying]));

    const txSpy = spyTransactions();
    const base = storageBackend();
    let storageCallsInTx = 0;
    const removedKeys: string[] = [];

    setStorageBackend(
      wrapStorageBackend({
        exists: async (key) => {
          if (txSpy.active) storageCallsInTx++;
          return base.exists(key);
        },
        readBytes: async (key) => {
          if (txSpy.active) storageCallsInTx++;
          return base.readBytes(key);
        },
        putBytes: async (key, bytes, ct) => {
          if (txSpy.active) storageCallsInTx++;
          return base.putBytes(key, bytes, ct);
        },
        remove: async (key) => {
          removedKeys.push(key);
          return base.remove(key);
        },
      })
    );

    try {
      await moveEntities("track", [moving], source, target, actorId);

      expect(storageCallsInTx).toBe(0);
      const [movedTrack] = await db
        .select({ projectId: tracks.projectId, image: tracks.image })
        .from(tracks)
        .where(eq(tracks.id, moving));
      expect(movedTrack?.projectId).toBe(target);
      expect(movedTrack?.image).not.toBeNull();
      expect(movedTrack?.image).not.toBe(missingKey);

      const [clonedImg] = await db
        .select({ projectId: images.projectId, size: images.size })
        .from(images)
        .where(eq(images.assetPath, movedTrack!.image!));
      expect(clonedImg).toEqual({ projectId: target, size: 123 });
      expect(await storedFileExists(movedTrack!.image!)).toBe(false);
      expect(removedKeys).not.toContain(movedTrack!.image!);
    } finally {
      setStorageBackend(null);
      txSpy.restore();
    }
  });
});
