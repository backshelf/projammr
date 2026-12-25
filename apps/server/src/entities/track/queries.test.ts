import { beforeEach, describe, expect, it } from "bun:test";
import { eq } from "drizzle-orm";
import { db } from "../../db/index.js";
import { assets } from "../../db/schema/assets.js";
import { trackAttachments } from "../../db/schema/attachments.js";
import { collectionTracks } from "../../db/schema/collections.js";
import { saves } from "../../db/schema/saves.js";
import { sessions, type Session } from "../../db/schema/sessions.js";
import { trackAudios, tracks } from "../../db/schema/tracks.js";
import { setupSuite } from "../../test/fixtures.js";
import {
  collectionQuerySchema,
  getCollection,
  getCollectionsPage,
  getCollectionSummaries,
  getCollectionTrackSummaries,
} from "../collection/queries.js";
import {
  deriveTrackMusicMeta,
  getQuietTracks,
  getTrackSessions,
  getTrackSummaries,
  getTracksPage,
  trackQuerySchema,
} from "./queries.js";

type MusicSession = Pick<Session, "main" | "rootNote" | "scale" | "tempo">;

const session = (fields: Partial<MusicSession> = {}): MusicSession => ({
  main: false,
  rootNote: null,
  scale: null,
  tempo: null,
  ...fields,
});

const NO_KEY = { key: null, keyTonic: null, keyScale: null };

/** A track nobody gave a key or a tempo. */
const bare = { rootNote: null, scale: null, tempo: null };

describe("deriveTrackMusicMeta", () => {
  it("takes what a person gave the track over its main session, a key as one value", () => {
    const main = session({
      main: true,
      rootNote: "A",
      scale: "Dorian",
      tempo: "174",
    });
    expect(
      deriveTrackMusicMeta({ ...bare, rootNote: "C", tempo: "87" }, [main])
    ).toEqual({ key: "C", keyTonic: "C", keyScale: null, bpm: "87" });
    expect(deriveTrackMusicMeta({ ...bare, tempo: "87" }, [main])).toEqual({
      key: "A Dorian",
      keyTonic: "A",
      keyScale: "Dorian",
      bpm: "87",
    });
  });

  it("derives key and tempo solely from the main session, supporting partial halves and ignoring non-main sessions", () => {
    const other = session({ rootNote: "F", scale: "major", tempo: "90" });
    const main = session({
      main: true,
      rootNote: "A",
      scale: "minor",
      tempo: "174",
    });
    expect(deriveTrackMusicMeta(bare, [other, main])).toEqual({
      key: "A minor",
      keyTonic: "A",
      keyScale: "minor",
      bpm: "174",
    });
    expect(deriveTrackMusicMeta(bare, [other])).toEqual({
      ...NO_KEY,
      bpm: null,
    });
    expect(deriveTrackMusicMeta(bare, [])).toEqual({ ...NO_KEY, bpm: null });
    expect(
      deriveTrackMusicMeta(bare, [session({ main: true, rootNote: "E#" })])
    ).toEqual({ key: "E#", keyTonic: "E#", keyScale: null, bpm: null });
    expect(
      deriveTrackMusicMeta(bare, [
        session({ main: true, rootNote: "", scale: "" }),
      ])
    ).toEqual({ ...NO_KEY, bpm: null });
  });
});

describe("getQuietTracks", () => {
  const suite = setupSuite("Quiet tracks");

  const BEFORE = new Date("2026-08-27T00:00:00.000Z");
  const LONG_AGO = new Date("2026-05-01T00:00:00.000Z");
  const RECENT = new Date("2026-09-20T00:00:00.000Z");
  const day = (n: number) => new Date(LONG_AGO.getTime() + n * 86_400_000);

  const quiet = (limit = 50) =>
    getQuietTracks(suite.projectId, { before: BEFORE, limit });

  beforeEach(async () => {
    await db.delete(tracks).where(eq(tracks.projectId, suite.projectId));
  });

  async function mkQuietTrack(
    title: string,
    touch: {
      updatedAt?: Date;
      saveAt?: Date;
      renderAt?: Date;
      percentage?: number;
    } = {}
  ) {
    const trackId = await suite.mkTrack(title);
    if (touch.saveAt) {
      const s = await suite.mkSession({ trackId });
      await db.insert(saves).values({
        sessionId: s.id,
        projectId: suite.projectId,
        fileUpdatedAt: touch.saveAt,
        source: "scan",
      });
    }
    if (touch.renderAt) {
      await suite.mkPrimaryAudioWithLoudness(trackId, -14);
      await db
        .update(trackAudios)
        .set({ createdAt: touch.renderAt })
        .where(eq(trackAudios.trackId, trackId));
    }
    const status =
      touch.percentage === undefined
        ? null
        : await suite.mkStatus(title, touch.percentage);
    await db
      .update(tracks)
      .set({
        updatedAt: touch.updatedAt ?? LONG_AGO,
        statusId: status?.id ?? null,
      })
      .where(eq(tracks.id, trackId));
    return trackId;
  }

  it("dates tracks by their newest touch across updatedAt, save, and render, and rescues tracks with recent saves or renders", async () => {
    const quietId = await mkQuietTrack("Saved old", {
      updatedAt: day(1),
      saveAt: day(5),
      renderAt: day(3),
      percentage: 40,
    });
    await mkQuietTrack("Saved lately", { saveAt: RECENT });
    await mkQuietTrack("Rendered lately", { renderAt: RECENT });

    const { tracks: rows, total } = await quiet();
    expect(total).toBe(1);
    expect(rows[0]).toMatchObject({
      id: quietId,
      lastTouchedAt: day(5),
      status: { percentage: 40 },
    });
  });

  it("orders the summaries by the same touch, so a DAW save lifts a track over a rename", async () => {
    const renamed = await mkQuietTrack("Renamed", { updatedAt: day(10) });
    const saved = await mkQuietTrack("Saved in the DAW", { saveAt: day(20) });
    const bounced = await mkQuietTrack("New version", { renderAt: day(15) });
    const shelved = await mkQuietTrack("Shelved", { saveAt: RECENT });
    await db
      .update(tracks)
      .set({ archivedAt: RECENT, updatedAt: LONG_AGO })
      .where(eq(tracks.id, shelved));

    const summaries = await getTrackSummaries(suite.projectId);
    expect(summaries.map(({ id }) => id)).toEqual([
      saved,
      bounced,
      renamed,
      shelved,
    ]);
    expect(summaries[0]).toMatchObject({
      lastTouchedAt: day(20),
      lastSaveAt: day(20),
    });
    expect(summaries[1]?.lastSaveAt).toBeNull();
  });

  it("lists a track's sessions main first, then by their last save, whatever was edited since", async () => {
    const trackId = await mkQuietTrack("Many sets", { saveAt: day(1) });
    const [main] = await getTrackSessions(trackId);
    const add = async (name: string, savesAt: Date[], updatedAt: Date) => {
      const { id } = await suite.mkSession({ trackId, name });
      for (const fileUpdatedAt of savesAt) {
        await db.insert(saves).values({
          sessionId: id,
          projectId: suite.projectId,
          fileUpdatedAt,
          source: "scan",
        });
      }
      await db.update(sessions).set({ updatedAt }).where(eq(sessions.id, id));
    };
    await add("mix v2", [day(3), day(2)], RECENT);
    await add("mix v3", [day(9)], LONG_AGO);

    expect(await getTrackSessions(trackId)).toMatchObject([
      { id: main!.id, main: true, saveCount: 1 },
      { name: "mix v3", lastSaveAt: day(9), saveCount: 1 },
      { name: "mix v2", lastSaveAt: day(3), saveCount: 2 },
    ]);
  });

  it("excludes archived and 100% done tracks, and orders oldest-first with id tiebreak and capped total", async () => {
    const archived = await mkQuietTrack("Shelved");
    await db
      .update(tracks)
      .set({ archivedAt: LONG_AGO })
      .where(eq(tracks.id, archived));
    await mkQuietTrack("Done", { percentage: 100 });

    const newer = await mkQuietTrack("Newer", {
      updatedAt: day(9),
      percentage: 99,
    });
    const tiedFirst = await mkQuietTrack("Tied first", { updatedAt: day(4) });
    const tiedSecond = await mkQuietTrack("Tied second", { updatedAt: day(4) });
    const oldest = await mkQuietTrack("Oldest", { updatedAt: day(1) });

    const full = await quiet();
    expect(full.tracks.map((r) => r.id)).toEqual([
      oldest,
      tiedFirst,
      tiedSecond,
      newer,
    ]);

    const capped = await quiet(2);
    expect(capped.tracks.map((r) => r.id)).toEqual([oldest, tiedFirst]);
    expect(capped.total).toBe(4);
  });
});

describe("getTracksPage audit filters and flags", () => {
  const suite = setupSuite("Track audit filters");

  beforeEach(async () => {
    await db.delete(tracks).where(eq(tracks.projectId, suite.projectId));
  });

  const pageWith = (params: Record<string, unknown>) =>
    getTracksPage(suite.projectId, trackQuerySchema.parse(params));

  it("lists, sorts, filters and counts by the key and tempo a track shows", async () => {
    const typed = await suite.mkTrack("Typed");
    await db
      .update(tracks)
      .set({ rootNote: "F#", scale: "Minor", tempo: "90" })
      .where(eq(tracks.id, typed));
    await suite.mkPrimaryAudioWithLoudness(typed, -10, undefined, {
      bpm: 180,
      musicalKey: "A major",
    });
    const fromSet = await suite.mkTrack("From its set");
    await suite.mkSession({
      trackId: fromSet,
      main: true,
      rootNote: "C",
      scale: "Major",
      tempo: "120",
    });
    const heard = await suite.mkTrack("Only detected");
    await suite.mkPrimaryAudioWithLoudness(heard, -10, undefined, {
      bpm: 140.2,
      musicalKey: "F♯ minor",
    });
    const unknown = await suite.mkTrack("Unknown");

    const page = await pageWith({ sort: "bpm.asc" });
    expect(page.rows.map((r) => r.id)).toEqual([
      typed,
      fromSet,
      heard,
      unknown,
    ]);
    expect(page.rows[2]).toMatchObject({
      key: null,
      bpm: null,
      detectedKey: "F♯ minor",
      detectedBpm: 140.2,
    });
    expect(page.facets.key).toMatchObject({ "F# Minor": 2, "C Major": 1 });
    expect((await pageWith({ sort: "key.asc" })).rows.map((r) => r.id)).toEqual(
      [fromSet, typed, heard, unknown]
    );

    const ids = async (params: Record<string, unknown>) =>
      (await pageWith({ sort: "bpm.asc", ...params })).rows.map((r) => r.id);
    expect(await ids({ key: "F# Minor" })).toEqual([typed, heard]);
    expect(await ids({ bpm: "100..150" })).toEqual([fromSet, heard]);
    expect(await ids({ bpm: "..100" })).toEqual([typed]);
    expect(await ids({ bpm: "quick.." })).toHaveLength(4);
  });

  it("computes hasNotes, audioCount and the primary version's length, and filters by hasNotes, hasAudio, hasImage, and hasSessions", async () => {
    const empty = await suite.mkTrack("Empty");
    const media = await suite.mkTrack("With media");

    await db.update(tracks).set({ notes: [] }).where(eq(tracks.id, empty));
    await db
      .update(tracks)
      .set({
        notes: [
          { type: "paragraph", content: [{ type: "text", text: "Draft" }] },
        ],
        image: "images/test-cover.jpg",
      })
      .where(eq(tracks.id, media));
    await suite.mkPrimaryAudioWithLoudness(media, -12);
    await db
      .update(trackAudios)
      .set({ durationMs: 221_000 })
      .where(eq(trackAudios.trackId, media));
    await suite.mkSession({ trackId: media, main: true });

    const byId = new Map((await pageWith({})).rows.map((r) => [r.id, r]));
    expect(byId.get(empty)).toMatchObject({
      hasNotes: false,
      audioCount: 0,
      latestVersion: null,
      primaryVersion: null,
      durationMs: null,
    });
    expect(byId.get(media)).toMatchObject({
      hasNotes: true,
      audioCount: 1,
      latestVersion: 1,
      primaryVersion: 1,
      durationMs: 221_000,
    });

    for (const key of ["hasNotes", "hasImage", "hasAudio", "hasSessions"]) {
      expect((await pageWith({ [key]: true })).rows.map((r) => r.id)).toEqual([
        media,
      ]);
      expect((await pageWith({ [key]: false })).rows.map((r) => r.id)).toEqual([
        empty,
      ]);
    }
  });

  it("says what there is to play: a version or an audio attachment on a track, a version in a collection", async () => {
    const attach = async (trackId: number, name: string) => {
      const [asset] = await db
        .insert(assets)
        .values({
          name,
          type: "application/octet-stream",
          size: 0,
          assetPath: `./static/assets/playable-${trackId}`,
          projectId: suite.projectId,
        })
        .returning({ id: assets.id });
      await db.insert(trackAttachments).values({ trackId, assetId: asset!.id });
    };
    const collect = async (title: string, trackIds: number[]) => {
      const id = await suite.mkCollection(title);
      await db
        .insert(collectionTracks)
        .values(trackIds.map((trackId) => ({ collectionId: id, trackId })));
      return id;
    };
    const versioned = await suite.mkTrack("Versioned");
    const attached = await suite.mkTrack("Attached");
    const papers = await suite.mkTrack("Papers");
    await suite.mkPrimaryAudioWithLoudness(versioned, -12);
    await attach(attached, "Rough.WAV");
    await attach(papers, "contract.pdf");
    const full = await collect("Full", [versioned, papers]);
    const silent = await collect("Silent", [attached, papers]);

    const playable = (rows: { id: number; hasPlayableAudio: boolean }[]) =>
      new Set(rows.filter((r) => r.hasPlayableAudio).map((r) => r.id));
    const ofTracks = new Set([versioned, attached]);
    expect(playable((await pageWith({})).rows)).toEqual(ofTracks);
    expect(playable(await getTrackSummaries(suite.projectId))).toEqual(
      ofTracks
    );
    expect(playable(await getCollectionTrackSummaries(full))).toEqual(
      new Set([versioned])
    );

    const { rows } = await getCollectionsPage(
      suite.projectId,
      collectionQuerySchema.parse({})
    );
    expect(playable(rows)).toEqual(new Set([full]));
    expect(playable(rows.flatMap((row) => row.tracks))).toEqual(ofTracks);
    expect(playable(await getCollectionSummaries(suite.projectId))).toEqual(
      new Set([full])
    );
    expect((await getCollection(full)).hasPlayableAudio).toBe(true);
    expect((await getCollection(silent)).hasPlayableAudio).toBe(false);
  });

  it("filters by key, BPM, loudness and release date, open-ended or not, and counts the keys", async () => {
    const slow = await suite.mkTrack("Slow");
    const fast = await suite.mkTrack("Fast");
    const bare = await suite.mkTrack("Bare");
    for (const [trackId, tempo, rootNote, lufs, releaseDate] of [
      [slow, "92.5", "C", -14, "2026-03-01"],
      [fast, "174", "F#", -7, "2026-09-10"],
    ] as const) {
      await suite.mkPrimaryAudioWithLoudness(trackId, lufs);
      const session = await suite.mkSession({ trackId, main: true });
      await db
        .update(sessions)
        .set({ tempo, rootNote, scale: "Minor" })
        .where(eq(sessions.id, session.id));
      await db
        .update(tracks)
        .set({ releaseDate })
        .where(eq(tracks.id, trackId));
    }
    const idsFor = async (params: Record<string, unknown>) =>
      (await pageWith(params)).rows.map((r) => r.id).sort((a, b) => a - b);

    expect(await idsFor({ key: "F# Minor" })).toEqual([fast]);
    expect(await idsFor({ bpm: "90..100" })).toEqual([slow]);
    expect(await idsFor({ bpm: "100.." })).toEqual([fast]);
    expect(await idsFor({ lufs: "..-8" })).toEqual([slow]);
    expect(await idsFor({ releaseDate: "2026-09-01.." })).toEqual([fast]);
    // A range that does not read narrows nothing.
    expect(await idsFor({ bpm: "fast" })).toEqual([slow, fast, bare]);

    const { facets } = await pageWith({ key: "F# Minor" });
    expect(facets.key).toEqual({ "C Minor": 1, "F# Minor": 1 });
    expect((await pageWith({})).facets.hasAudio).toEqual({ true: 2, false: 1 });
  });

  it("sorts by artist and groups by collection", async () => {
    const zed = await suite.mkTrack("Zed's");
    const amy = await suite.mkTrack("Amy's");
    const nobody = await suite.mkTrack("Nobody's");
    for (const [id, artists] of [
      [zed, ["Zed"]],
      [amy, ["amy", "Zed"]],
      [nobody, []],
    ] as [number, string[]][]) {
      await db.update(tracks).set({ artists }).where(eq(tracks.id, id));
    }
    const byArtist = await pageWith({ sort: "artists" });
    expect(byArtist.rows.map((r) => r.id)).toEqual([amy, zed, nobody]);

    const ep = await suite.mkCollection("EP");
    await db
      .insert(collectionTracks)
      .values({ collectionId: ep, trackId: amy });
    const grouped = await pageWith({ groupBy: "collection" });
    expect(grouped.groups).toEqual([
      { key: String(ep), label: "EP", count: 1 },
      { key: "__none__", label: "No collection", count: 2 },
    ]);
  });
});
