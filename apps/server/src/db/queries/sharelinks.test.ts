import { eq, getColumns } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { signUpAndSignIn, type Actor } from "../../test/fixtures.js";
import { db } from "../index.js";
import { assets } from "../schema/assets.js";
import { collections, collectionTracks } from "../schema/collections.js";
import { comments } from "../schema/comments.js";
import { members, projects } from "../schema/projects.js";
import {
  sharelinks,
  sharelinkSnapshotTrackAudios,
} from "../schema/sharelinks.js";
import {
  LAZY_TRACK_AUDIO_COLUMNS,
  sharedTrackAudioColumns,
  trackAudios,
  tracks,
} from "../schema/tracks.js";
import { seedScale } from "../../test/priority.js";
import {
  convertSharelink,
  createShareComment,
  createSharelink,
  deleteShareComment,
  getShareComments,
  getSharelink,
  listSharelinks,
  resolveSharelinkCoverTrack,
  resolveSharelinkStreamTrack,
  updateShareComment,
  updateSharelink,
  updateSharelinkTracks,
} from "./sharelinks.js";

/**
 * Route-level sharelink access, revocation, snapshots, and guest commenting live
 * in `routes/sharelinks.test.ts`. This file covers query-level invariants not
 * exercised there: connected↔snapshot conversion cleanup, extending an expired
 * link, preserving comments on revoke, and cross-guest/cross-link comment guards.
 */
let projectId: number;
let priorityId: number;
let trackId: number;
let secondTrackAudioId: number;
let primaryTrackAudioId: number;
let editor: Actor;
let viewer: Actor;
let outsider: Actor;

async function makeAudio(name: string, isPrimary: boolean, version: number) {
  const [asset] = await db
    .insert(assets)
    .values({
      name,
      type: "audio/wav",
      size: 1,
      assetPath: `x/${name}`,
      projectId,
    })
    .returning({ id: assets.id });
  const [audio] = await db
    .insert(trackAudios)
    .values({ trackId, assetId: asset!.id, version, isPrimary })
    .returning({ id: trackAudios.id });
  return audio!.id;
}

async function status(fn: () => Promise<unknown>): Promise<number> {
  try {
    await fn();
    return 200;
  } catch (error) {
    if (error instanceof HTTPException) return error.status;
    throw error;
  }
}

beforeAll(async () => {
  const [project] = await db
    .insert(projects)
    .values({ name: `Sharelinks Test ${Date.now()}` })
    .returning({ id: projects.id });
  projectId = project!.id;
  priorityId = await seedScale(projectId);

  editor = await signUpAndSignIn("Sharelinks Editor");
  viewer = await signUpAndSignIn("Sharelinks Viewer");
  outsider = await signUpAndSignIn("Sharelinks Outsider");
  await db.insert(members).values([
    { projectId, userId: editor.userId, role: "editor" },
    { projectId, userId: viewer.userId, role: "viewer" },
  ]);

  const [track] = await db
    .insert(tracks)
    .values({ title: "Shared Track", artists: [], projectId, priorityId })
    .returning({ id: tracks.id });
  trackId = track!.id;

  primaryTrackAudioId = await makeAudio("primary.wav", true, 1);
  secondTrackAudioId = await makeAudio("alt-take.wav", false, 2);
});

afterAll(async () => {
  await db.delete(projects).where(eq(projects.id, projectId));
});

describe("sharelink lifecycle invariants", () => {
  it("refuses viewer and outsider creation, and allows extending an expired link back to active", async () => {
    expect(
      await status(() =>
        createSharelink(
          "connected",
          { entityType: "track", entityId: trackId },
          viewer.userId
        )
      )
    ).toBe(403);
    expect(
      await status(() =>
        createSharelink(
          "connected",
          { entityType: "track", entityId: trackId },
          outsider.userId
        )
      )
    ).toBe(403);

    const link = await createSharelink(
      "connected",
      { entityType: "track", entityId: trackId },
      editor.userId
    );
    await db
      .update(sharelinks)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(sharelinks.token, link.token));
    expect(await status(() => getSharelink(link.token))).toBe(410);

    await updateSharelink(link.token, editor.userId, {
      expiresAt: new Date(Date.now() + 60_000),
    });
    expect((await getSharelink(link.token)).token).toBe(link.token);
  });

  it("freezes a connected link into a snapshot and cleans up snapshot rows when converted back", async () => {
    const link = await createSharelink(
      "connected",
      { entityType: "track", entityId: trackId },
      editor.userId
    );

    const asSnapshot = await convertSharelink(link.token, editor.userId, {
      shareType: "snapshot",
    });
    expect(asSnapshot.shareType).toBe("snapshot");
    expect(
      await db
        .select()
        .from(sharelinkSnapshotTrackAudios)
        .where(eq(sharelinkSnapshotTrackAudios.sharelinkId, asSnapshot.id))
    ).toHaveLength(1);

    const backToConnected = await convertSharelink(link.token, editor.userId, {
      shareType: "connected",
    });
    expect(backToConnected.shareType).toBe("connected");
    expect(
      await db
        .select()
        .from(sharelinkSnapshotTrackAudios)
        .where(eq(sharelinkSnapshotTrackAudios.sharelinkId, asSnapshot.id))
    ).toHaveLength(0);
  });

  it("keeps comments written through a revoked link", async () => {
    const link = await createSharelink(
      "connected",
      { entityType: "track", entityId: trackId },
      editor.userId
    );
    const guest = await signUpAndSignIn("Sharelinks Guest Revoke");
    const comment = await createShareComment(link.token, guest.userId, {
      trackAudioId: primaryTrackAudioId,
      content: "Written before the revoke",
    });
    await updateSharelink(link.token, editor.userId, { enabled: false });

    const [row] = await db
      .select({ id: comments.id })
      .from(comments)
      .where(eq(comments.id, comment.id));
    expect(row).toBeDefined();
  });

  it("forbids guests from amending another guest's comment or reaching comments outside the share's granted versions", async () => {
    const granting = await createSharelink(
      "connected",
      { entityType: "track", entityId: trackId },
      editor.userId
    );
    const author = await signUpAndSignIn("Sharelinks Guest F");
    const bystander = await signUpAndSignIn("Sharelinks Guest G");

    const comment = await createShareComment(granting.token, author.userId, {
      trackAudioId: primaryTrackAudioId,
      content: "Mine",
    });

    expect(
      await status(() =>
        updateShareComment(granting.token, bystander.userId, comment.id, {
          content: "Not yours",
        })
      )
    ).toBe(403);
    expect(
      await status(() =>
        deleteShareComment(granting.token, bystander.userId, comment.id)
      )
    ).toBe(403);

    // Another link pointing at a different version must not reach this comment.
    const elsewhere = await createSharelink(
      "snapshot",
      {
        entityType: "track",
        entityId: trackId,
        snapshotOverrides: {
          title: "Alt take only",
          trackAudios: [{ id: secondTrackAudioId }],
        },
      },
      editor.userId
    );
    expect(
      await status(() =>
        updateShareComment(elsewhere.token, author.userId, comment.id, {
          content: "Reaching",
        })
      )
    ).toBe(404);
    expect(
      await status(() =>
        createShareComment(granting.token, author.userId, {
          trackAudioId: secondTrackAudioId,
          content: "Unshared version",
        })
      )
    ).toBe(404);
  });
});

async function captureQueries<T>(fn: () => Promise<T>) {
  const queries: string[] = [];
  const original = Client.prototype.query;
  Client.prototype.query = function (this: Client, ...args: unknown[]) {
    const first = args[0];
    const text =
      typeof first === "string"
        ? first
        : first && typeof first === "object" && "text" in first
          ? String((first as { text: unknown }).text)
          : "";
    if (text) queries.push(text);
    return (original as (...a: unknown[]) => unknown).apply(this, args);
  } as Client["query"];
  try {
    const result = await fn();
    return { result, queries };
  } finally {
    Client.prototype.query = original;
  }
}

const trackAudioSqlCols = getColumns(trackAudios);
const ALL_LAZY_SQL_COLUMNS = LAZY_TRACK_AUDIO_COLUMNS.map(
  (key) => trackAudioSqlCols[key].name
);
const NON_PEAKS_LAZY_SQL_COLUMNS = LAZY_TRACK_AUDIO_COLUMNS.filter(
  (key) => key !== "audioPeaks"
).map((key) => trackAudioSqlCols[key].name);

function assertSelectsNoSqlColumns(queries: string[], forbidden: string[]) {
  const joined = queries.join("\n");
  for (const col of forbidden) {
    expect(joined).not.toContain(`"${col}"`);
  }
}

describe("sharelink column projections and single-track lookups", () => {
  it("excludes all 8 lazy columns from sharedTrackAudioColumns() by default and allows opting into audioPeaks only", () => {
    const baseKeys = Object.keys(sharedTrackAudioColumns());
    expect(baseKeys).not.toContain("primaryPinned");
    expect(baseKeys).not.toContain("bouncedFromSaveId");
    // What the team writes about a version is theirs, not a listener's.
    expect(baseKeys).not.toContain("label");
    expect(baseKeys).not.toContain("note");
    for (const col of LAZY_TRACK_AUDIO_COLUMNS) {
      expect(baseKeys).not.toContain(col);
    }

    const withPeaksKeys = Object.keys(
      sharedTrackAudioColumns({ includeAudioPeaks: true })
    );
    expect(withPeaksKeys).toContain("audioPeaks");
    expect(withPeaksKeys).not.toContain("primaryPinned");
    expect(withPeaksKeys).not.toContain("bouncedFromSaveId");
    for (const col of LAZY_TRACK_AUDIO_COLUMNS) {
      if (col !== "audioPeaks") {
        expect(withPeaksKeys).not.toContain(col);
      }
    }
  });

  it("reads only audioPeaks in getSharelink, zero lazy columns on management/hot paths, and uses bounded single-track queries", async () => {
    const [collection] = await db
      .insert(collections)
      .values({ title: "Projection Collection", projectId, priorityId })
      .returning({ id: collections.id });
    const collectionId = collection!.id;

    const peaks = Array.from({ length: 1000 }, (_, i) =>
      Number((i / 1000).toFixed(4))
    );
    const heavyBlobs = {
      audioPeaks: peaks,
      ltas: { hz: [100, 1000, 10000], db: [-12, -8, -15] },
      sections: [{ startMs: 0, endMs: 10000, group: "A" }],
      loudnessCurve: [-14, -13.5, null, -12],
      correlationCurve: [0.9, 0.85, 0.92],
      clipping: [{ binIndex: 1, samples: 2, over: true }],
      pitchTrack: [440, 442, 0],
      bandEnvelope: { hopMs: 50, bands: 5, data: "AAAAAA==" },
    };

    const collectionAudioIds: number[] = [];
    for (let i = 1; i <= 3; i++) {
      const [t] = await db
        .insert(tracks)
        .values({
          title: `Collection Track ${i}`,
          artists: [],
          projectId,
          priorityId,
        })
        .returning({ id: tracks.id });
      const [asset] = await db
        .insert(assets)
        .values({
          name: `col-track-${i}.wav`,
          type: "audio/wav",
          size: 4096,
          assetPath: `x/col-track-${i}.wav`,
          projectId,
        })
        .returning({ id: assets.id });
      const [audio] = await db
        .insert(trackAudios)
        .values({
          trackId: t!.id,
          assetId: asset!.id,
          version: 1,
          isPrimary: true,
          ...heavyBlobs,
        })
        .returning({ id: trackAudios.id });
      await db.insert(collectionTracks).values({
        collectionId,
        trackId: t!.id,
        trackNumber: i,
      });
      collectionAudioIds.push(audio!.id);
    }

    const targetAudioId = collectionAudioIds[1]!;

    // 1. Editor creation (connected + snapshot via writeSnapshot) selects zero lazy columns.
    const { result: connected, queries: createConnQueries } =
      await captureQueries(() =>
        createSharelink(
          "connected",
          { entityType: "collection", entityId: collectionId },
          editor.userId
        )
      );
    assertSelectsNoSqlColumns(createConnQueries, ALL_LAZY_SQL_COLUMNS);
    expect(connected.tracks).toHaveLength(3);
    expect(connected.tracks[0]!.trackAudio.audioPeaks).toBeUndefined();

    const { result: snapshot, queries: createSnapQueries } =
      await captureQueries(() =>
        createSharelink(
          "snapshot",
          { entityType: "collection", entityId: collectionId },
          editor.userId
        )
      );
    assertSelectsNoSqlColumns(createSnapQueries, ALL_LAZY_SQL_COLUMNS);
    expect(snapshot.tracks).toHaveLength(3);
    expect(snapshot.tracks[0]!.trackAudio.audioPeaks).toBeUndefined();

    // 2. Editor management endpoints (list, update, updateTracks, convert) select zero lazy columns.
    const { result: listed, queries: listQueries } = await captureQueries(() =>
      listSharelinks("collection", collectionId, editor.userId)
    );
    assertSelectsNoSqlColumns(listQueries, ALL_LAZY_SQL_COLUMNS);
    expect(listed.length).toBeGreaterThanOrEqual(2);
    for (const item of listed) {
      for (const track of item.tracks) {
        expect(track.trackAudio.audioPeaks).toBeUndefined();
        expect("ltas" in track.trackAudio).toBe(false);
        expect(track.trackAudio.id).toBeDefined();
        expect(track.trackAudio.trackId).toBeDefined();
      }
    }

    const { queries: updateQueries } = await captureQueries(() =>
      updateSharelink(snapshot.token, editor.userId, {
        description: "Updated",
      })
    );
    assertSelectsNoSqlColumns(updateQueries, ALL_LAZY_SQL_COLUMNS);

    const { queries: updateTracksQueries } = await captureQueries(() =>
      updateSharelinkTracks(snapshot.token, editor.userId, {
        trackAudios: collectionAudioIds.map((id) => ({ id })),
      })
    );
    assertSelectsNoSqlColumns(updateTracksQueries, ALL_LAZY_SQL_COLUMNS);

    const { queries: convertQueries } = await captureQueries(() =>
      convertSharelink(connected.token, editor.userId, {
        shareType: "snapshot",
      })
    );
    assertSelectsNoSqlColumns(convertQueries, ALL_LAZY_SQL_COLUMNS);
    await convertSharelink(connected.token, editor.userId, {
      shareType: "connected",
    });

    // 3. Guest GET /:token (connected + snapshot) selects audio_peaks only and drops the other 7 lazy columns.
    for (const token of [connected.token, snapshot.token]) {
      const { result: guestShare, queries: guestQueries } =
        await captureQueries(() => getSharelink(token));
      expect(guestQueries.join("\n")).toContain('"audio_peaks"');
      assertSelectsNoSqlColumns(guestQueries, NON_PEAKS_LAZY_SQL_COLUMNS);
      expect(guestShare.tracks).toHaveLength(3);
      for (const track of guestShare.tracks) {
        expect(track.trackAudio.audioPeaks).toEqual(peaks);
        expect("ltas" in track.trackAudio).toBe(false);
        expect("sections" in track.trackAudio).toBe(false);
      }
    }

    // 4. Single-track stream & cover resolvers select zero lazy columns and execute 2 bounded queries.
    for (const token of [connected.token, snapshot.token]) {
      const { result: streamRes, queries: streamQueries } =
        await captureQueries(() =>
          resolveSharelinkStreamTrack(token, targetAudioId)
        );
      assertSelectsNoSqlColumns(streamQueries, ALL_LAZY_SQL_COLUMNS);
      expect(streamQueries).toHaveLength(2);
      expect(streamQueries[1]!.toLowerCase()).toContain("limit");
      expect(streamRes.track.assetPath).toBe("x/col-track-2.wav");

      const { queries: coverQueries } = await captureQueries(() =>
        resolveSharelinkCoverTrack(token, targetAudioId)
      );
      assertSelectsNoSqlColumns(coverQueries, ALL_LAZY_SQL_COLUMNS);
      expect(coverQueries).toHaveLength(2);
      expect(coverQueries[1]!.toLowerCase()).toContain("limit");
    }

    // 5. Comment membership checks select zero lazy columns and never join assets or images.
    const guest = await signUpAndSignIn("Projection Guest");
    for (const token of [connected.token, snapshot.token]) {
      const { result: created, queries: postQueries } = await captureQueries(
        () =>
          createShareComment(token, guest.userId, {
            trackAudioId: targetAudioId,
            content: "Lean check",
          })
      );
      assertSelectsNoSqlColumns(postQueries, ALL_LAZY_SQL_COLUMNS);
      expect(postQueries.join("\n")).not.toContain('"assets"');

      const { queries: getCommentsQueries } = await captureQueries(() =>
        getShareComments(token, targetAudioId, guest.userId)
      );
      assertSelectsNoSqlColumns(getCommentsQueries, ALL_LAZY_SQL_COLUMNS);
      expect(getCommentsQueries.join("\n")).not.toContain('"assets"');

      const { queries: editQueries } = await captureQueries(() =>
        updateShareComment(token, guest.userId, created.id, {
          content: "Lean check edited",
        })
      );
      assertSelectsNoSqlColumns(editQueries, ALL_LAZY_SQL_COLUMNS);

      const { queries: deleteQueries } = await captureQueries(() =>
        deleteShareComment(token, guest.userId, created.id)
      );
      assertSelectsNoSqlColumns(deleteQueries, ALL_LAZY_SQL_COLUMNS);
    }

    // Outside-share trackAudioId still fails with 404.
    expect(
      await status(() =>
        resolveSharelinkStreamTrack(connected.token, primaryTrackAudioId)
      )
    ).toBe(404);
    expect(
      await status(() =>
        resolveSharelinkCoverTrack(snapshot.token, primaryTrackAudioId)
      )
    ).toBe(404);
  });
});
