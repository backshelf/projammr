import { and, eq, inArray, sql } from "drizzle-orm";
import {
  spectrumEnvelope,
  type Spectrum,
  type SpectrumEnvelope,
} from "@workspace/dsp/spectrum";
import { isAudioName } from "../../lib/media.js";
import { db } from "../index.js";
import { assets } from "../schema/assets.js";
import { collectionTracks } from "../schema/collections.js";
import { trackAudios, tracks } from "../schema/tracks.js";
import {
  isOutstandingAnalysis,
  maybeAutoEnqueueAudioAnalysis,
} from "./track-audio-queue.js";

/**
 * The stored durations for a set of track audios, keyed by track audio id.
 * A row whose analysis has fallen behind `ANALYSIS_VERSION` still returns its
 * last measured duration while a fresh one is queued, the same as every other
 * lazy reader — a stale number beats no number, and the map fills in as
 * outstanding rows are analysed. Rows with no duration yet are absent from
 * the map.
 */
export async function getTrackAudioDurations(
  trackAudioIds: number[]
): Promise<Map<number, number>> {
  const durations = new Map<number, number>();
  if (trackAudioIds.length === 0) return durations;

  const rows = await db
    .select({
      id: trackAudios.id,
      durationMs: trackAudios.durationMs,
      name: assets.name,
      analysisVersion: trackAudios.analysisVersion,
      projectId: tracks.projectId,
    })
    .from(trackAudios)
    .innerJoin(assets, eq(assets.id, trackAudios.assetId))
    .innerJoin(tracks, eq(tracks.id, trackAudios.trackId))
    .where(inArray(trackAudios.id, trackAudioIds));

  const unanalysed: { id: number; projectId: number }[] = [];
  for (const row of rows) {
    if (row.durationMs != null) durations.set(row.id, row.durationMs);
    if (isOutstandingAnalysis(row.analysisVersion) && isAudioName(row.name)) {
      unanalysed.push({ id: row.id, projectId: row.projectId });
    }
  }
  await maybeAutoEnqueueAudioAnalysis(unanalysed);

  return durations;
}

type CollectionRuntime = {
  /** Summed playing time of the primary audios whose duration is known. */
  runtimeMs: number;
  /** False while any primary audio is still waiting on its duration. */
  complete: boolean;
};

/**
 * Total playing time of a collection in milliseconds: the sum of its tracks'
 * primary audio durations. Tracks with no primary audio contribute nothing, so
 * a part-filled collection still reports the runtime it has. A primary audio
 * that has not been analysed yet also contributes nothing, and makes the total
 * incomplete rather than wrong.
 */
export async function getCollectionRuntimeMs(
  collectionId: number
): Promise<CollectionRuntime> {
  const rows = await db
    .select({ id: trackAudios.id })
    .from(collectionTracks)
    .innerJoin(
      trackAudios,
      and(
        eq(trackAudios.trackId, collectionTracks.trackId),
        eq(trackAudios.isPrimary, true)
      )
    )
    .where(eq(collectionTracks.collectionId, collectionId));

  const durations = await getTrackAudioDurations(rows.map((r) => r.id));
  return {
    runtimeMs: [...durations.values()].reduce((total, ms) => total + ms, 0),
    complete: durations.size === rows.length,
  };
}

type CollectionLoudness = {
  /** Quietest primary audio's integrated loudness, in LUFS. */
  min: number;
  /** Loudest primary audio's integrated loudness, in LUFS. */
  max: number;
  /** Median integrated loudness across measured primary audios, in LUFS. */
  median: number;
  /** How many primary audios have a measured loudness. */
  measured: number;
  /** How many tracks in the collection have a primary audio at all. */
  total: number;
  /** Each track with a measured primary audio, in track order. */
  tracks: { id: number; title: string; lufs: number }[];
};

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1]! + sorted[mid]!) / 2
    : sorted[mid]!;
}

type CollectionSpectrum = SpectrumEnvelope & {
  /** How many primary audios have a measured spectrum. */
  measured: number;
  /** How many tracks in the collection have a primary audio at all. */
  total: number;
};

type CollectionTempo = {
  /** Slowest detected tempo, in BPM. */
  min: number;
  /** Fastest detected tempo, in BPM. */
  max: number;
  /** Median detected tempo across measured primary audios, in BPM. */
  median: number;
  /** How many primary audios have a detected tempo. */
  measured: number;
  /** Each track with a detected tempo, in track order. */
  tracks: { id: number; title: string; bpm: number }[];
};

type CollectionKeyTrack = {
  id: number;
  title: string;
  /** The primary audio's detected key, e.g. `"F♯ minor"`. */
  key: string;
};

type CollectionAudioSummary = {
  loudness: CollectionLoudness | null;
  spectrum: CollectionSpectrum | null;
  tempo: CollectionTempo | null;
  /** Every track with a detected key, in track order — one dot per track on
   *  the circle of fifths, not aggregated by key. */
  keys: CollectionKeyTrack[];
};

/** One of a collection's primary audios, with whatever has been measured of it. */
type PrimaryAudioRow = {
  id: number;
  lufs: number | null;
  ltas: Spectrum | null;
  bpm: number | null;
  musicalKey: string | null;
  name: string;
  trackId: number;
  title: string;
  analysisVersion: number | null;
};

/**
 * The collection's primary audios in track order, with whatever has been
 * measured of each. Rows still missing a measurement have their analysis
 * queued, so a later read finds more of them filled in.
 */
async function collectionPrimaryAudios(
  collectionId: number
): Promise<PrimaryAudioRow[]> {
  const rows = await db
    .select({
      id: trackAudios.id,
      lufs: trackAudios.lufs,
      ltas: trackAudios.ltas,
      bpm: trackAudios.bpm,
      musicalKey: trackAudios.musicalKey,
      name: assets.name,
      trackId: tracks.id,
      projectId: tracks.projectId,
      title: tracks.title,
      analysisVersion: trackAudios.analysisVersion,
    })
    .from(collectionTracks)
    .innerJoin(
      trackAudios,
      and(
        eq(trackAudios.trackId, collectionTracks.trackId),
        eq(trackAudios.isPrimary, true)
      )
    )
    .innerJoin(assets, eq(assets.id, trackAudios.assetId))
    .innerJoin(tracks, eq(tracks.id, collectionTracks.trackId))
    .where(eq(collectionTracks.collectionId, collectionId))
    .orderBy(
      sql`${collectionTracks.trackNumber} asc nulls last`,
      collectionTracks.trackId
    );

  await maybeAutoEnqueueAudioAnalysis(
    rows
      .filter(
        (row) =>
          isOutstandingAnalysis(row.analysisVersion) && isAudioName(row.name)
      )
      .map((row) => ({ id: row.id, projectId: row.projectId }))
  );
  return rows;
}

/**
 * Loudness spread across a collection's tracks' primary audios: the range and
 * median of whatever has been measured so far, plus how much of the
 * collection that covers. `null` when nothing has a primary audio measured
 * yet, so the caller can show "not analysed" rather than a bogus zero.
 * `measured < total` while analysis is still running, which is what the
 * client polls this endpoint to notice.
 */
function summariseLoudness(rows: PrimaryAudioRow[]): CollectionLoudness | null {
  const measuredTracks = rows.flatMap((row) =>
    row.lufs == null
      ? []
      : [{ id: row.trackId, title: row.title, lufs: row.lufs }]
  );
  if (measuredTracks.length === 0) return null;

  const measured = measuredTracks.map((track) => track.lufs);
  return {
    min: Math.min(...measured),
    max: Math.max(...measured),
    median: median(measured),
    measured: measured.length,
    total: rows.length,
    tracks: measuredTracks,
  };
}

/**
 * The spectral envelope of the collection's measured primary audios: the
 * power-domain mean curve and the band-wise spread around it. `null` until one
 * of them has a spectrum.
 */
function summariseSpectrum(rows: PrimaryAudioRow[]): CollectionSpectrum | null {
  const curves = rows.flatMap((row) => (row.ltas ? [row.ltas] : []));
  const envelope = spectrumEnvelope(curves);
  if (!envelope) return null;
  return { ...envelope, measured: curves.length, total: rows.length };
}

/**
 * Tempo spread across a collection's tracks' primary audios, the same shape
 * as {@link summariseLoudness}: `null` until something has a detected tempo.
 */
function summariseTempo(rows: PrimaryAudioRow[]): CollectionTempo | null {
  const measuredTracks = rows.flatMap((row) =>
    row.bpm == null ? [] : [{ id: row.trackId, title: row.title, bpm: row.bpm }]
  );
  if (measuredTracks.length === 0) return null;
  const measured = measuredTracks.map((track) => track.bpm);
  return {
    min: Math.min(...measured),
    max: Math.max(...measured),
    median: median(measured),
    measured: measured.length,
    tracks: measuredTracks,
  };
}

/**
 * Every track with a detected key, in track order — a dot per track rather
 * than an aggregated count, so `CollectionKeys` can place each one on the
 * circle of fifths and name it on hover. Empty until something has a
 * detected key.
 */
function summariseKeys(rows: PrimaryAudioRow[]): CollectionKeyTrack[] {
  return rows.flatMap((row) =>
    row.musicalKey == null
      ? []
      : [{ id: row.trackId, title: row.title, key: row.musicalKey }]
  );
}

/** Every summary from one read, since the status route wants all of them. */
export async function getCollectionAudioSummary(
  collectionId: number
): Promise<CollectionAudioSummary> {
  const rows = await collectionPrimaryAudios(collectionId);
  return {
    loudness: summariseLoudness(rows),
    spectrum: summariseSpectrum(rows),
    tempo: summariseTempo(rows),
    keys: summariseKeys(rows),
  };
}
