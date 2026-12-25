import { and, eq, inArray, isNotNull, notInArray, sql } from "drizzle-orm";
import { z } from "zod";
import { mapConcurrent } from "../../lib/concurrency.js";
import { SECOND_MS } from "../../lib/duration.js";
import { isAudioName } from "../../lib/media.js";
import { storedFileExists } from "../../lib/storage.js";
import { db } from "../index.js";
import { assets } from "../schema/assets.js";
import { sessionAttachments, trackAttachments } from "../schema/attachments.js";
import { sessions } from "../schema/sessions.js";
import { silenceSchema, trackAudios, tracks } from "../schema/tracks.js";
import type { ProjectPolicy } from "./project-policy.js";
import { isOutstandingAnalysis } from "./track-audio-queue.js";

/**
 * One version of a track's audio, and everything an audit reasons over: the
 * asset it points at, the sessions that asset is attached to (each carrying
 * whether that session belongs to the same track as this version), whether
 * the stored file is still on disk, and its measured content. Never carries
 * `audioPeaks`/`ltas` — an audit reads facts about a version, not its
 * waveform.
 */
const auditVersionSchema = z.object({
  id: z.number(),
  version: z.number(),
  isPrimary: z.boolean(),
  primaryPinned: z.boolean(),
  asset: z.object({
    id: z.number(),
    name: z.string(),
    type: z.string(),
    size: z.number(),
    fingerprint: z.string().nullable(),
    localFilepath: z.string().nullable(),
    createdAt: z.date(),
  }),
  sessions: z.array(
    z.object({
      id: z.number(),
      name: z.string(),
      linkedToThisTrack: z.boolean(),
    })
  ),
  fileExists: z.boolean(),
  analysis: z.object({
    current: z.boolean(),
    durationMs: z.number().nullable(),
    lufs: z.number().nullable(),
    lra: z.number().nullable(),
    truePeakDb: z.number().nullable(),
    silence: silenceSchema.nullable(),
    /** Number of 50 ms bins that clipped. */
    clippedBins: z.number(),
    /** Total full-scale frames across every clipped bin. */
    clippedFrames: z.number(),
    /** Number of clipped bins whose true peak passed 0 dBTP. */
    clippedOverBins: z.number(),
    bpm: z.number().nullable(),
    bpmConfidence: z.number().nullable(),
    musicalKey: z.string().nullable(),
    keyConfidence: z.number().nullable(),
    /** The lowest-numbered other current version of this track this one's fingerprint duplicates. */
    duplicateOfId: z.number().nullable(),
  }),
});
type AuditVersion = z.infer<typeof auditVersionSchema>;

/** One project track's audio versions, plus the attached audio files that are not versions of it. */
const auditTrackSchema = z.object({
  trackId: z.number(),
  title: z.string(),
  versions: z.array(auditVersionSchema),
  unlinkedCandidates: z.array(
    z.object({
      assetId: z.number(),
      name: z.string(),
      /** Whether it is attached to the track itself, not only to one of its sessions. */
      attachedToTrack: z.boolean(),
      /** The other tracks it is a version of. */
      versionOfTrackIds: z.array(z.number()),
    })
  ),
});
type AuditTrack = z.infer<typeof auditTrackSchema>;

/**
 * Every code a finding can carry, one entry per row `audioFindings` knows
 * how to raise. The one place a new finding code is declared.
 */
const FINDING_CODES = [
  "missing_file",
  "analysis_outstanding",
  "no_audio",
  "no_primary",
  "stale_primary",
  "unlinked_candidate",
  "duplicate_across_tracks",
  "name_mismatch",
  "too_short",
  "near_silent",
  "hot_peak",
  "long_silence_lead",
  "long_silence_tail",
  "clipping",
  "duplicate_version",
] as const;

/** The tool the model can call to act on a finding, when one exists. */
const FINDING_FIXES = [
  "queue_analysis",
  "set_primary_audio",
  "link_audio_versions",
  "unlink_audio_version",
] as const;

/** A finding's stable identity: what went wrong, at what severity, and the tool that can fix it. */
const findingSchema = z.object({
  code: z.enum(FINDING_CODES),
  severity: z.enum(["error", "warn", "info"]),
  trackId: z.number(),
  trackAudioId: z.number().optional(),
  message: z.string(),
  fix: z.enum(FINDING_FIXES).optional(),
});
type Finding = z.infer<typeof findingSchema>;

/** The facts {@link audioFindings} reasons over, plus the findings themselves. */
export const audioAuditSchema = z.object({
  tracks: z.array(auditTrackSchema),
  duplicateFingerprints: z.array(
    z.object({
      fingerprint: z.string(),
      tracks: z.array(z.object({ id: z.number(), title: z.string() })),
    })
  ),
  findings: z.array(findingSchema),
});
export type AudioAudit = z.infer<typeof audioAuditSchema>;

/**
 * Every fact a project's audio audit reasons over, gathered in three
 * statements: each track's versions joined to their asset and to `tracks`
 * for the title; the sessions those assets are attached to, so a version can
 * say which of its sessions belong to its own track; and the asset
 * fingerprints shared across more than one track, project-wide regardless of
 * `trackIds`, since a duplicate spans whatever tracks hold it. A track with
 * no version at all is a fourth cheap select over the same scope, and
 * `fileExists` runs {@link storedFileExists} for every version in parallel
 * rather than one at a time.
 *
 * `trackIds`, when given, pages the read to that subset of the project's
 * tracks — the whole-catalogue read a large project would otherwise force.
 */
export async function auditProjectAudio(
  projectId: number,
  trackIds?: number[]
): Promise<Omit<AudioAudit, "findings">> {
  const scope = and(
    eq(tracks.projectId, projectId),
    trackIds && trackIds.length > 0 ? inArray(tracks.id, trackIds) : undefined
  );

  const versionRows = await db
    .select({
      id: trackAudios.id,
      trackId: trackAudios.trackId,
      trackTitle: tracks.title,
      version: trackAudios.version,
      isPrimary: trackAudios.isPrimary,
      primaryPinned: trackAudios.primaryPinned,
      durationMs: trackAudios.durationMs,
      lufs: trackAudios.lufs,
      lra: trackAudios.lra,
      truePeakDb: trackAudios.truePeakDb,
      analysisVersion: trackAudios.analysisVersion,
      silence: trackAudios.silence,
      bpm: trackAudios.bpm,
      bpmConfidence: trackAudios.bpmConfidence,
      musicalKey: trackAudios.musicalKey,
      keyConfidence: trackAudios.keyConfidence,
      duplicateOfId: trackAudios.duplicateOfId,
      // `clipping` is a lazy column (LAZY_TRACK_AUDIO_COLUMNS) — the array
      // itself is never selected here, only what the audit needs computed in
      // SQL: how many bins clipped, how many full-scale frames they cover in
      // total, and how many of them also passed 0 dBTP.
      clippedBins:
        sql<number>`coalesce(jsonb_array_length(${trackAudios.clipping}), 0)`.mapWith(
          Number
        ),
      clippedFrames: sql<number>`coalesce((
        select sum((elem->>'samples')::int)
        from jsonb_array_elements(coalesce(${trackAudios.clipping}, '[]'::jsonb)) as elem
      ), 0)`.mapWith(Number),
      clippedOverBins: sql<number>`coalesce((
        select count(*)
        from jsonb_array_elements(coalesce(${trackAudios.clipping}, '[]'::jsonb)) as elem
        where (elem->>'over')::boolean
      ), 0)`.mapWith(Number),
      assetId: assets.id,
      assetName: assets.name,
      assetType: assets.type,
      assetSize: assets.size,
      assetFingerprint: assets.fingerprint,
      assetLocalFilepath: assets.localFilepath,
      assetCreatedAt: assets.createdAt,
      assetPath: assets.assetPath,
    })
    .from(trackAudios)
    .innerJoin(tracks, eq(tracks.id, trackAudios.trackId))
    .innerJoin(assets, eq(assets.id, trackAudios.assetId))
    .where(scope)
    .orderBy(trackAudios.trackId, trackAudios.version);

  const assetIds = [...new Set(versionRows.map((row) => row.assetId))];
  const versionedTrackIds = [...new Set(versionRows.map((row) => row.trackId))];

  const [
    fileExists,
    sessionRows,
    duplicateRows,
    unversionedTracks,
    sessionTracks,
  ] = await Promise.all([
    mapConcurrent(versionRows, 16, (row) => storedFileExists(row.assetPath)),
    assetIds.length === 0
      ? []
      : db
          .select({
            assetId: sessionAttachments.assetId,
            sessionId: sessions.id,
            sessionName: sessions.name,
            sessionTrackId: sessions.trackId,
          })
          .from(sessionAttachments)
          .innerJoin(sessions, eq(sessions.id, sessionAttachments.sessionId))
          .where(inArray(sessionAttachments.assetId, assetIds)),
    db
      .select({
        fingerprint: assets.fingerprint,
        // Titled here, since a track in the group can be outside `trackIds`.
        tracks: sql<
          { id: number; title: string }[]
        >`jsonb_agg(distinct jsonb_build_object('id', ${tracks.id}, 'title', ${tracks.title}))`,
      })
      .from(assets)
      .innerJoin(trackAudios, eq(trackAudios.assetId, assets.id))
      .innerJoin(tracks, eq(tracks.id, trackAudios.trackId))
      .where(
        and(eq(tracks.projectId, projectId), isNotNull(assets.fingerprint))
      )
      .groupBy(assets.fingerprint)
      .having(sql`count(distinct ${trackAudios.trackId}) > 1`),
    db
      .select({ id: tracks.id, title: tracks.title })
      .from(tracks)
      .where(and(scope, notInArray(tracks.id, versionedTrackIds))),
    // Which of the scope's tracks have a session at all, so the candidate
    // fan-out below only runs for tracks a session attachment could name.
    db
      .select({ trackId: sessions.trackId })
      .from(sessions)
      .where(
        and(
          eq(sessions.projectId, projectId),
          isNotNull(sessions.trackId),
          trackIds && trackIds.length > 0
            ? inArray(sessions.trackId, trackIds)
            : undefined
        )
      ),
  ]);

  const sessionsByAsset = new Map<number, typeof sessionRows>();
  for (const row of sessionRows) {
    if (row.assetId == null) continue;
    const list = sessionsByAsset.get(row.assetId) ?? [];
    list.push(row);
    sessionsByAsset.set(row.assetId, list);
  }

  const versionsByTrack = new Map<number, AuditVersion[]>();
  versionRows.forEach((row, index) => {
    const list = versionsByTrack.get(row.trackId) ?? [];
    list.push({
      id: row.id,
      version: row.version,
      isPrimary: row.isPrimary,
      primaryPinned: row.primaryPinned,
      asset: {
        id: row.assetId,
        name: row.assetName,
        type: row.assetType,
        size: row.assetSize,
        fingerprint: row.assetFingerprint,
        localFilepath: row.assetLocalFilepath,
        createdAt: row.assetCreatedAt,
      },
      sessions: (sessionsByAsset.get(row.assetId) ?? []).map((session) => ({
        id: session.sessionId,
        name: session.sessionName,
        linkedToThisTrack: session.sessionTrackId === row.trackId,
      })),
      fileExists: fileExists[index]!,
      analysis: {
        current: !isOutstandingAnalysis(row.analysisVersion),
        durationMs: row.durationMs,
        lufs: row.lufs,
        lra: row.lra,
        truePeakDb: row.truePeakDb,
        silence: row.silence,
        clippedBins: row.clippedBins,
        clippedFrames: row.clippedFrames,
        clippedOverBins: row.clippedOverBins,
        bpm: row.bpm,
        bpmConfidence: row.bpmConfidence,
        musicalKey: row.musicalKey,
        keyConfidence: row.keyConfidence,
        duplicateOfId: row.duplicateOfId,
      },
    });
    versionsByTrack.set(row.trackId, list);
  });

  const titles = new Map<number, string>();
  for (const row of versionRows) titles.set(row.trackId, row.trackTitle);
  for (const row of unversionedTracks) titles.set(row.id, row.title);

  const tracksWithSessions = new Set(
    sessionTracks
      .map((row) => row.trackId)
      .filter((trackId): trackId is number => trackId != null)
  );

  // Batch unlinked audio candidates across all session-bearing tracks in scope
  // in two queries instead of calling `getCandidateAudios` N+1 times.
  const candidateTrackIds = [...titles.keys()].filter((trackId) =>
    tracksWithSessions.has(trackId)
  );
  const candidatesByTrack = new Map<number, AuditTrack["unlinkedCandidates"]>();
  if (candidateTrackIds.length > 0) {
    const linkedAssetIdsByTrack = new Map<number, Set<number>>();
    for (const [trackId, versions] of versionsByTrack) {
      linkedAssetIdsByTrack.set(
        trackId,
        new Set(versions.map((version) => version.asset.id))
      );
    }

    const [directRows, sessionAttachmentRows] = await Promise.all([
      db
        .select({
          trackId: trackAttachments.trackId,
          assetId: assets.id,
          name: assets.name,
        })
        .from(trackAttachments)
        .innerJoin(assets, eq(assets.id, trackAttachments.assetId))
        .where(inArray(trackAttachments.trackId, candidateTrackIds)),
      db
        .select({
          trackId: sessions.trackId,
          assetId: assets.id,
          name: assets.name,
        })
        .from(sessionAttachments)
        .innerJoin(sessions, eq(sessions.id, sessionAttachments.sessionId))
        .innerJoin(assets, eq(assets.id, sessionAttachments.assetId))
        .where(inArray(sessions.trackId, candidateTrackIds)),
    ]);

    const candidateAssetIds = [...directRows, ...sessionAttachmentRows].map(
      (row) => row.assetId
    );
    const versionTracks = new Map<number, number[]>();
    if (candidateAssetIds.length > 0) {
      const rows = await db
        .select({ assetId: trackAudios.assetId, trackId: trackAudios.trackId })
        .from(trackAudios)
        .where(inArray(trackAudios.assetId, candidateAssetIds))
        .orderBy(trackAudios.trackId);
      for (const { assetId, trackId } of rows) {
        versionTracks.set(assetId, [
          ...(versionTracks.get(assetId) ?? []),
          trackId,
        ]);
      }
    }

    // The track's own attachments first, so a file on both the track and one
    // of its sessions counts as attached to the track.
    const seenByTrack = new Map<number, Set<number>>();
    for (const row of [
      ...directRows.map((r) => ({ ...r, attachedToTrack: true })),
      ...sessionAttachmentRows.map((r) => ({ ...r, attachedToTrack: false })),
    ]) {
      if (row.trackId == null || !isAudioName(row.name)) continue;
      if (linkedAssetIdsByTrack.get(row.trackId)?.has(row.assetId)) continue;
      let seen = seenByTrack.get(row.trackId);
      if (!seen) {
        seen = new Set<number>();
        seenByTrack.set(row.trackId, seen);
      }
      if (seen.has(row.assetId)) continue;
      seen.add(row.assetId);
      const list = candidatesByTrack.get(row.trackId) ?? [];
      list.push({
        assetId: row.assetId,
        name: row.name,
        attachedToTrack: row.attachedToTrack,
        versionOfTrackIds: versionTracks.get(row.assetId) ?? [],
      });
      candidatesByTrack.set(row.trackId, list);
    }
  }

  const auditTracks: AuditTrack[] = [...titles.keys()]
    .sort((a, b) => a - b)
    .map((trackId) => ({
      trackId,
      title: titles.get(trackId)!,
      versions: versionsByTrack.get(trackId) ?? [],
      unlinkedCandidates: candidatesByTrack.get(trackId) ?? [],
    }));

  const duplicateFingerprints = duplicateRows.map((row) => ({
    fingerprint: row.fingerprint!,
    tracks: row.tracks,
  }));

  return { tracks: auditTracks, duplicateFingerprints };
}

/** The project's thresholds `audioFindings` measures content findings against. */
type AuditThresholds = Pick<
  ProjectPolicy["audio"],
  | "auditTooShortSeconds"
  | "auditNearSilentLufs"
  | "auditHotPeakDbtp"
  | "auditLeadSilenceSeconds"
  | "auditTailSilenceSeconds"
  | "auditNameMismatch"
>;

/** A crude token overlap between an asset name and a title, both lower-cased with separators removed. */
function nameSimilarity(assetName: string, title: string): number {
  const tokens = (s: string) =>
    new Set(
      s
        .toLowerCase()
        .replace(/\.[a-z0-9]{1,8}$/, "")
        .split(/[^a-z0-9]+/)
        .filter((t) => t.length > 1)
    );
  const a = tokens(assetName);
  const b = tokens(title);
  if (a.size === 0 || b.size === 0) return 1; // nothing to compare is not a mismatch
  let shared = 0;
  for (const t of a) if (b.has(t)) shared += 1;
  return shared / Math.min(a.size, b.size);
}

/**
 * Turns an {@link AudioAudit}'s facts into the sentences the model reasons
 * over: file and analysis integrity first, then track-to-audio consistency,
 * then content anomalies from the stored duration, loudness and true peak,
 * each measured against the project's `thresholds`. `name_mismatch` fires
 * only when a version's file name reads like another track's title better
 * than its own.
 */
export function audioFindings(
  audit: Omit<AudioAudit, "findings">,
  thresholds: AuditThresholds
): Finding[] {
  const out: Finding[] = [];
  const titles = new Map(audit.tracks.map((t) => [t.trackId, t.title]));

  for (const track of audit.tracks) {
    const { trackId, title, versions } = track;
    // A file on the track itself was put there as a file, or left there when
    // its version was unlinked; one that is another track's version belongs to
    // that track. Neither is something to link here.
    const toLink = track.unlinkedCandidates.filter(
      (c) => !c.attachedToTrack && c.versionOfTrackIds.length === 0
    );
    if (versions.length === 0) {
      out.push({
        code: "no_audio",
        severity: "info",
        trackId,
        message: `"${title}" has no version.`,
        fix: toLink.length ? "link_audio_versions" : undefined,
      });
    }
    if (versions.length > 0 && !versions.some((v) => v.isPrimary)) {
      out.push({
        code: "no_primary",
        severity: "warn",
        trackId,
        message: `"${title}" has ${versions.length} versions and no primary.`,
        fix: "set_primary_audio",
      });
    }
    const newest = versions.at(-1);
    const primary = versions.find((v) => v.isPrimary);
    if (
      newest &&
      primary &&
      newest.id !== primary.id &&
      !primary.primaryPinned
    ) {
      out.push({
        code: "stale_primary",
        severity: "info",
        trackId,
        trackAudioId: newest.id,
        message: `"${title}": the primary is v${primary.version}; v${newest.version} (${newest.asset.name}) is newer.`,
        fix: "set_primary_audio",
      });
    }
    for (const c of toLink) {
      out.push({
        code: "unlinked_candidate",
        severity: "info",
        trackId,
        message: `"${title}": ${c.name} is attached to one of its sets but is not a version.`,
        fix: "link_audio_versions",
      });
    }
    for (const v of versions) {
      const label = `"${title}" v${v.version} (${v.asset.name})`;
      if (!v.fileExists) {
        out.push({
          code: "missing_file",
          severity: "error",
          trackId,
          trackAudioId: v.id,
          message: `${label}: the stored file is gone.`,
          fix: "unlink_audio_version",
        });
        continue;
      }
      if (!v.analysis.current) {
        out.push({
          code: "analysis_outstanding",
          severity: "warn",
          trackId,
          trackAudioId: v.id,
          message: `${label}: not analysed yet.`,
          fix: "queue_analysis",
        });
        continue;
      }
      const {
        durationMs,
        lufs,
        truePeakDb,
        silence,
        clippedBins,
        clippedFrames,
        clippedOverBins,
        duplicateOfId,
      } = v.analysis;
      if (
        durationMs != null &&
        durationMs < thresholds.auditTooShortSeconds * SECOND_MS
      ) {
        out.push({
          code: "too_short",
          severity: "warn",
          trackId,
          trackAudioId: v.id,
          message: `${label}: only ${(durationMs / 1000).toFixed(1)} s long.`,
        });
      }
      if (lufs != null && lufs < thresholds.auditNearSilentLufs) {
        out.push({
          code: "near_silent",
          severity: "warn",
          trackId,
          trackAudioId: v.id,
          message: `${label}: ${lufs.toFixed(1)} LUFS integrated, near silent.`,
        });
      }
      if (truePeakDb != null && truePeakDb > thresholds.auditHotPeakDbtp) {
        out.push({
          code: "hot_peak",
          severity: "info",
          trackId,
          trackAudioId: v.id,
          message: `${label}: true peak ${truePeakDb.toFixed(1)} dBTP.`,
        });
      }
      if (
        silence &&
        silence.leadMs > thresholds.auditLeadSilenceSeconds * SECOND_MS
      ) {
        out.push({
          code: "long_silence_lead",
          severity: "info",
          trackId,
          trackAudioId: v.id,
          message: `${label}: ${(silence.leadMs / 1000).toFixed(1)} s of leading silence.`,
        });
      }
      if (
        silence &&
        silence.tailMs > thresholds.auditTailSilenceSeconds * SECOND_MS
      ) {
        out.push({
          code: "long_silence_tail",
          severity: "info",
          trackId,
          trackAudioId: v.id,
          message: `${label}: ${(silence.tailMs / 1000).toFixed(1)} s of trailing silence.`,
        });
      }
      if (clippedBins > 0) {
        out.push({
          code: "clipping",
          severity: "warn",
          trackId,
          trackAudioId: v.id,
          message: `${label}: ${clippedBins} clipped 50 ms bins, ${clippedFrames} full-scale frames, ${clippedOverBins} bins over 0 dBTP.`,
        });
      }
      if (duplicateOfId != null) {
        const duplicateOf = versions.find(
          (other) => other.id === duplicateOfId
        );
        const duplicateLabel = duplicateOf
          ? `v${duplicateOf.version} (${duplicateOf.asset.name})`
          : `version ${duplicateOfId}`;
        out.push({
          code: "duplicate_version",
          severity: "warn",
          trackId,
          trackAudioId: v.id,
          message: `${label}: duplicates ${duplicateLabel}.`,
          fix: "unlink_audio_version",
        });
      }
      // Name mismatch: flagged only when the name matches another track's title better than its own.
      const own = nameSimilarity(v.asset.name, title);
      if (own < thresholds.auditNameMismatch) {
        const better = [...titles].find(
          ([id, t]) => id !== trackId && nameSimilarity(v.asset.name, t) > own
        );
        if (better) {
          out.push({
            code: "name_mismatch",
            severity: "warn",
            trackId,
            trackAudioId: v.id,
            message: `${label}: the file name reads like "${better[1]}".`,
          });
        }
      }
    }
  }

  for (const group of audit.duplicateFingerprints) {
    for (const track of group.tracks) {
      const others = group.tracks
        .filter((other) => other.id !== track.id)
        .map((other) => `"${other.title}" (track ${other.id})`)
        .join(", ");
      out.push({
        code: "duplicate_across_tracks",
        severity: "warn",
        trackId: track.id,
        message: `"${track.title}": the same audio file is also a version of ${others}.`,
      });
    }
  }

  return out;
}
