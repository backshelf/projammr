import { beforeEach, describe, expect, it } from "bun:test";
import { eq } from "drizzle-orm";
import { db } from "../../db/index.js";
import { saves } from "../../db/schema/saves.js";
import type { Session } from "../../db/schema/sessions.js";
import { trackAudios, tracks } from "../../db/schema/tracks.js";
import { setupSuite } from "../../test/fixtures.js";
import {
  deriveTrackMusicMeta,
  getQuietTracks,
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

describe("deriveTrackMusicMeta", () => {
  it("derives key and tempo solely from the main session, supporting partial halves and ignoring non-main sessions", () => {
    const other = session({ rootNote: "F", scale: "major", tempo: "90" });
    const main = session({
      main: true,
      rootNote: "A",
      scale: "minor",
      tempo: "174",
    });
    expect(deriveTrackMusicMeta([other, main])).toEqual({
      key: "A minor",
      keyTonic: "A",
      keyScale: "minor",
      bpm: "174",
    });
    expect(deriveTrackMusicMeta([other])).toEqual({ ...NO_KEY, bpm: null });
    expect(deriveTrackMusicMeta([])).toEqual({ ...NO_KEY, bpm: null });
    expect(
      deriveTrackMusicMeta([session({ main: true, rootNote: "E#" })])
    ).toEqual({ key: "E#", keyTonic: "E#", keyScale: null, bpm: null });
    expect(
      deriveTrackMusicMeta([session({ main: true, rootNote: "", scale: "" })])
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

  it("computes hasNotes/audioCount and filters by hasNotes, hasAudio, hasImage, and hasSessions", async () => {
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
    await suite.mkSession({ trackId: media, main: true });

    const byId = new Map((await pageWith({})).rows.map((r) => [r.id, r]));
    expect(byId.get(empty)).toMatchObject({ hasNotes: false, audioCount: 0 });
    expect(byId.get(media)).toMatchObject({ hasNotes: true, audioCount: 1 });

    for (const key of ["hasNotes", "hasImage", "hasAudio", "hasSessions"]) {
      expect((await pageWith({ [key]: true })).rows.map((r) => r.id)).toEqual([
        media,
      ]);
      expect((await pageWith({ [key]: false })).rows.map((r) => r.id)).toEqual([
        empty,
      ]);
    }
  });
});
