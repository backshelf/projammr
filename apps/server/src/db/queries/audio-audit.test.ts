import { mkdir, rm, writeFile } from "node:fs/promises";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { ANALYSIS_VERSION } from "@workspace/dsp/version";
import { storedFilePath } from "../../lib/storage.js";
import { db } from "../index.js";
import { assets } from "../schema/assets.js";
import { sessionAttachments } from "../schema/attachments.js";
import { projects } from "../schema/projects.js";
import { sessions } from "../schema/sessions.js";
import { trackAudios, tracks, type NewTrackAudio } from "../schema/tracks.js";
import { DEFAULT_PROJECT_POLICY } from "./project-policy.js";
import { seedScale } from "../../test/priority.js";
import {
  audioFindings,
  auditProjectAudio,
  type AudioAudit,
} from "./track-audio-audit.js";

let projectId: number;
let priorityId: number;
let dir: string;

let sharedTrackId: number;
let sharedOtherTrackId: number;
let sharedSessionId: number;
let noAudioTrackId: number;
let missingFileTrackId: number;
let candidateAssetId: number;
let contentTrackId: number;
let contentV1Id: number;
let contentV2Id: number;

async function mkStoredFile(key: string) {
  const path = storedFilePath(key);
  await mkdir(path.slice(0, path.lastIndexOf("/")), { recursive: true });
  await writeFile(path, "");
}

async function mkTrack(title: string) {
  const [track] = await db
    .insert(tracks)
    .values({ title, artists: [], projectId, priorityId })
    .returning({ id: tracks.id });
  return track!.id;
}

async function mkAsset(name: string, fingerprint: string | null = null) {
  const assetPath = `${dir}/${crypto.randomUUID()}-${name}`;
  const [asset] = await db
    .insert(assets)
    .values({
      name,
      type: "audio/wav",
      size: 0,
      assetPath,
      projectId,
      fingerprint,
    })
    .returning({ id: assets.id });
  return { id: asset!.id, assetPath };
}

async function mkVersion(
  trackId: number,
  assetId: number,
  version: number,
  extra: Partial<
    Omit<NewTrackAudio, "trackId" | "assetId" | "version" | "analysisVersion">
  > = {}
) {
  const [row] = await db
    .insert(trackAudios)
    .values({
      trackId,
      assetId,
      version,
      analysisVersion: ANALYSIS_VERSION,
      ...extra,
    })
    .returning({ id: trackAudios.id });
  return row!.id;
}

beforeAll(async () => {
  dir = `assets/audio-audit-test-${crypto.randomUUID()}`;

  const [project] = await db
    .insert(projects)
    .values({ name: `Audio Audit ${Date.now()}` })
    .returning({ id: projects.id });
  projectId = project!.id;
  priorityId = await seedScale(projectId);

  const shared = await mkAsset("shared-take.wav", "fp-shared");
  await mkStoredFile(shared.assetPath);
  sharedTrackId = await mkTrack("Shared A");
  sharedOtherTrackId = await mkTrack("Shared B");
  await mkVersion(sharedTrackId, shared.id, 1, {
    isPrimary: true,
    durationMs: 60_000,
    lufs: -14,
    truePeakDb: -3,
  });
  await mkVersion(sharedOtherTrackId, shared.id, 1, {
    isPrimary: true,
    durationMs: 60_000,
    lufs: -14,
    truePeakDb: -3,
  });
  const [sharedSession] = await db
    .insert(sessions)
    .values({
      name: "Shared Session",
      daw: "Ableton",
      projectId,
      priorityId,
      trackId: sharedTrackId,
    })
    .returning({ id: sessions.id });
  sharedSessionId = sharedSession!.id;
  await db
    .insert(sessionAttachments)
    .values({ sessionId: sharedSessionId, assetId: shared.id });

  noAudioTrackId = await mkTrack("No Audio");

  missingFileTrackId = await mkTrack("Missing File");
  const gone = await mkAsset("gone.wav");
  await mkVersion(missingFileTrackId, gone.id, 1, { isPrimary: true });

  const [session] = await db
    .insert(sessions)
    .values({
      name: "Session",
      daw: "Ableton",
      projectId,
      priorityId,
      trackId: missingFileTrackId,
    })
    .returning({ id: sessions.id });
  const candidate = await mkAsset("candidate-take.wav");
  candidateAssetId = candidate.id;
  await mkStoredFile(candidate.assetPath);
  await db
    .insert(sessionAttachments)
    .values({ sessionId: session!.id, assetId: candidate.id });

  contentTrackId = await mkTrack("Content");
  const v1Asset = await mkAsset("content-v1.wav");
  await mkStoredFile(v1Asset.assetPath);
  contentV1Id = await mkVersion(contentTrackId, v1Asset.id, 1, {
    isPrimary: true,
    silence: { leadMs: 2_500, tailMs: 3_500 },
    clipping: [
      { binIndex: 0, samples: 10, over: false },
      { binIndex: 1, samples: 6, over: true },
    ],
    bpm: 120.5,
    bpmConfidence: 0.9,
    musicalKey: "F♯ minor",
    keyConfidence: 0.8,
  });
  const v2Asset = await mkAsset("content-v2.wav");
  await mkStoredFile(v2Asset.assetPath);
  contentV2Id = await mkVersion(contentTrackId, v2Asset.id, 2, {
    duplicateOfId: contentV1Id,
  });
});

afterAll(async () => {
  await db.delete(projects).where(eq(projects.id, projectId));
  await rm(storedFilePath(dir), { recursive: true, force: true });
});

describe("auditProjectAudio", () => {
  it("reports duplicate fingerprints, missing files, unlinked candidates, silence, clipping, and scoped trackIds", async () => {
    const audit = await auditProjectAudio(projectId);
    const byId = new Map(audit.tracks.map((t) => [t.trackId, t]));

    expect(byId.get(sharedTrackId)!.versions[0]!.sessions).toEqual([
      { id: sharedSessionId, name: "Shared Session", linkedToThisTrack: true },
    ]);
    expect(byId.get(sharedOtherTrackId)!.versions[0]!.sessions).toEqual([
      { id: sharedSessionId, name: "Shared Session", linkedToThisTrack: false },
    ]);
    expect(byId.get(noAudioTrackId)!.versions).toEqual([]);
    expect(byId.get(missingFileTrackId)!.versions[0]!.fileExists).toBe(false);
    expect(byId.get(missingFileTrackId)!.unlinkedCandidates).toEqual([
      {
        assetId: candidateAssetId,
        name: "candidate-take.wav",
        attachedToTrack: false,
        versionOfTrackIds: [],
      },
    ]);
    expect(audit.duplicateFingerprints).toEqual([
      expect.objectContaining({
        fingerprint: "fp-shared",
        tracks: expect.arrayContaining([
          { id: sharedTrackId, title: "Shared A" },
          { id: sharedOtherTrackId, title: "Shared B" },
        ]),
      }),
    ]);

    const [v1, v2] = byId.get(contentTrackId)!.versions;
    expect(v1!.analysis).toMatchObject({
      silence: { leadMs: 2_500, tailMs: 3_500 },
      clippedBins: 2,
      clippedFrames: 16,
      clippedOverBins: 1,
      bpm: 120.5,
      musicalKey: "F♯ minor",
      duplicateOfId: null,
    });
    expect(v2!.analysis.duplicateOfId).toBe(contentV1Id);
    expect(v2!.id).toBe(contentV2Id);

    const scoped = await auditProjectAudio(projectId, [noAudioTrackId]);
    expect(scoped.tracks.map((t) => t.trackId)).toEqual([noAudioTrackId]);

    // The other track is named even when the audit is of one of the two.
    const one = await auditProjectAudio(projectId, [sharedTrackId]);
    expect(
      audioFindings(one, thresholds).find(
        (f) =>
          f.code === "duplicate_across_tracks" && f.trackId === sharedTrackId
      )?.message
    ).toBe(
      `"Shared A": the same audio file is also a version of "Shared B" (track ${sharedOtherTrackId}).`
    );
  });
});

type FindingsVersion = AudioAudit["tracks"][number]["versions"][number];

function mkFindingsVersion(
  overrides: Partial<Omit<FindingsVersion, "analysis">> & {
    analysis?: Partial<FindingsVersion["analysis"]>;
  } = {}
): FindingsVersion {
  return {
    id: 1,
    version: 1,
    isPrimary: true,
    primaryPinned: false,
    asset: {
      id: 1,
      name: "take.wav",
      type: "audio/wav",
      size: 0,
      fingerprint: null,
      localFilepath: null,
      createdAt: new Date(),
    },
    sessions: [],
    fileExists: true,
    ...overrides,
    analysis: {
      current: true,
      durationMs: 60_000,
      lufs: -14,
      lra: 6,
      truePeakDb: -3,
      silence: null,
      clippedBins: 0,
      clippedFrames: 0,
      clippedOverBins: 0,
      bpm: null,
      bpmConfidence: null,
      musicalKey: null,
      keyConfidence: null,
      duplicateOfId: null,
      ...overrides.analysis,
    },
  };
}

const mkCandidate = (
  assetId: number,
  overrides: Partial<
    AudioAudit["tracks"][number]["unlinkedCandidates"][number]
  > = {}
) => ({
  assetId,
  name: "take.wav",
  attachedToTrack: false,
  versionOfTrackIds: [],
  ...overrides,
});

const thresholds = DEFAULT_PROJECT_POLICY.audio;
const findingsFor = (
  tracks: AudioAudit["tracks"],
  duplicateFingerprints: AudioAudit["duplicateFingerprints"] = []
) => audioFindings({ tracks, duplicateFingerprints }, thresholds);

describe("audioFindings", () => {
  it("flags structural track/version issues (no_audio, no_primary, stale_primary, unlinked_candidate, duplicates)", () => {
    expect(
      findingsFor(
        [
          {
            trackId: 1,
            title: "Empty",
            versions: [],
            unlinkedCandidates: [mkCandidate(9)],
          },
          {
            trackId: 2,
            title: "No Primary",
            versions: [mkFindingsVersion({ isPrimary: false })],
            unlinkedCandidates: [],
          },
          {
            trackId: 3,
            title: "Stale",
            versions: [
              mkFindingsVersion({ id: 1, version: 1, isPrimary: true }),
              mkFindingsVersion({
                id: 2,
                version: 2,
                isPrimary: false,
                analysis: { duplicateOfId: 1 },
              }),
            ],
            unlinkedCandidates: [mkCandidate(10)],
          },
        ],
        [
          {
            fingerprint: "fp",
            tracks: [
              { id: 1, title: "Empty" },
              { id: 2, title: "No Primary" },
            ],
          },
        ]
      )
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "no_audio",
          trackId: 1,
          fix: "link_audio_versions",
        }),
        expect.objectContaining({
          code: "no_primary",
          trackId: 2,
          fix: "set_primary_audio",
        }),
        expect.objectContaining({
          code: "stale_primary",
          trackId: 3,
          trackAudioId: 2,
        }),
        expect.objectContaining({ code: "unlinked_candidate", trackId: 3 }),
        expect.objectContaining({ code: "duplicate_version", trackId: 3 }),
        expect.objectContaining({
          code: "duplicate_across_tracks",
          trackId: 1,
        }),
        expect.objectContaining({
          code: "duplicate_across_tracks",
          trackId: 2,
        }),
      ])
    );
  });

  it("suggests no link for a file on the track itself, or one that is another track's version", () => {
    const settled = [
      mkCandidate(9, { attachedToTrack: true }),
      mkCandidate(10, { versionOfTrackIds: [2] }),
    ];
    expect(
      findingsFor([
        {
          trackId: 1,
          title: "Empty",
          versions: [],
          unlinkedCandidates: settled,
        },
        {
          trackId: 3,
          title: "Split",
          versions: [mkFindingsVersion()],
          unlinkedCandidates: settled,
        },
      ])
    ).toEqual([
      {
        code: "no_audio",
        severity: "info",
        trackId: 1,
        message: '"Empty" has no version.',
        fix: undefined,
      },
    ]);
  });

  it("short-circuits other per-version findings when the file is missing or analysis is outstanding", () => {
    expect(
      findingsFor([
        {
          trackId: 1,
          title: "Gone",
          versions: [
            mkFindingsVersion({
              fileExists: false,
              analysis: { durationMs: 1_000, lufs: -60 },
            }),
          ],
          unlinkedCandidates: [],
        },
      ])
    ).toEqual([
      expect.objectContaining({
        code: "missing_file",
        severity: "error",
        fix: "unlink_audio_version",
      }),
    ]);

    expect(
      findingsFor([
        {
          trackId: 1,
          title: "Unanalysed",
          versions: [
            mkFindingsVersion({
              analysis: {
                current: false,
                durationMs: null,
                lufs: null,
                lra: null,
                truePeakDb: null,
              },
            }),
          ],
          unlinkedCandidates: [],
        },
      ])
    ).toEqual([
      expect.objectContaining({
        code: "analysis_outstanding",
        severity: "warn",
        fix: "queue_analysis",
      }),
    ]);
  });

  it("checks exact threshold boundaries for duration, loudness, true peak, silence, and clipping", () => {
    const atBoundary = findingsFor([
      {
        trackId: 1,
        title: "At Boundary",
        versions: [
          mkFindingsVersion({
            analysis: {
              durationMs: thresholds.auditTooShortSeconds * 1000,
              lufs: thresholds.auditNearSilentLufs,
              truePeakDb: thresholds.auditHotPeakDbtp,
              silence: {
                leadMs: thresholds.auditLeadSilenceSeconds * 1000,
                tailMs: thresholds.auditTailSilenceSeconds * 1000,
              },
              clippedBins: 0,
            },
          }),
        ],
        unlinkedCandidates: [],
      },
    ]);
    expect(atBoundary).toEqual([]);

    const pastBoundary = findingsFor([
      {
        trackId: 1,
        title: "Past Boundary",
        versions: [
          mkFindingsVersion({
            analysis: {
              durationMs: thresholds.auditTooShortSeconds * 1000 - 1,
              lufs: thresholds.auditNearSilentLufs - 1,
              truePeakDb: thresholds.auditHotPeakDbtp + 1,
              silence: {
                leadMs: thresholds.auditLeadSilenceSeconds * 1000 + 1,
                tailMs: thresholds.auditTailSilenceSeconds * 1000 + 1,
              },
              clippedBins: 2,
              clippedFrames: 16,
              clippedOverBins: 1,
            },
          }),
        ],
        unlinkedCandidates: [],
      },
    ]);
    expect(pastBoundary.map((f) => f.code).sort()).toEqual([
      "clipping",
      "hot_peak",
      "long_silence_lead",
      "long_silence_tail",
      "near_silent",
      "too_short",
    ]);
  });

  it("flags name_mismatch only when a filename matches another track better than its own", () => {
    const mismatch = findingsFor([
      {
        trackId: 1,
        title: "Night Drive",
        versions: [
          mkFindingsVersion({
            asset: {
              ...mkFindingsVersion().asset,
              name: "canopy ambient outro.wav",
            },
          }),
        ],
        unlinkedCandidates: [],
      },
      { trackId: 2, title: "Canopy", versions: [], unlinkedCandidates: [] },
    ]);
    expect(mismatch).toContainEqual(
      expect.objectContaining({
        code: "name_mismatch",
        trackId: 1,
        message: expect.stringContaining("Canopy"),
      })
    );

    const generic = findingsFor([
      {
        trackId: 1,
        title: "Night Drive",
        versions: [
          mkFindingsVersion({
            asset: { ...mkFindingsVersion().asset, name: "take-04.wav" },
          }),
        ],
        unlinkedCandidates: [],
      },
    ]);
    expect(generic.some((f) => f.code === "name_mismatch")).toBe(false);
  });
});
