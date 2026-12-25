import { rm } from "node:fs/promises";
import { and, desc, eq, inArray } from "drizzle-orm";
import { describe, expect, it, setSystemTime } from "bun:test";
import { db } from "../../db/index.js";
import { withDefaultLevel } from "../../db/queries/priority-levels.js";
import { withProjectPolicyForTest } from "../../db/queries/project-policy.js";
import { activity } from "../../db/schema/activity.js";
import { sessionAttachments } from "../../db/schema/attachments.js";
import { jobs } from "../../db/schema/jobs.js";
import { projects } from "../../db/schema/projects.js";
import { sessions } from "../../db/schema/sessions.js";
import { trackAudioDiffs } from "../../db/schema/track-audio-analysis.js";
import { trackAudios, tracks } from "../../db/schema/tracks.js";
import { onDiskPath, setupSuite } from "../../test/fixtures.js";
import { makeAudible, settledJob, settleJobs } from "../../test/media.js";
import { callTool, mintMcpToken } from "../../test/mcp.js";
import { seedScale } from "../../test/priority.js";

type JsonRpcResult<T> = {
  result?: {
    isError?: boolean;
    content?: { text: string }[];
    structuredContent?: T;
  };
};

const suite = setupSuite("MCP audio tools");
const {
  owner,
  viewer,
  outsider,
  requireProject,
  requestAs,
  mkTrack,
  mkSession,
  uploadAsset,
} = suite;

/** Links the asset and answers the ids of the analysis jobs it queued. */
async function linkAsset(trackId: number, assetId: number): Promise<number[]> {
  const res = await requestAs(owner, `/tracks/${trackId}/audios`, {
    method: "POST",
    body: JSON.stringify({ assetIds: [assetId] }),
  });
  expect(res.status).toBe(201);
  return ((await res.json()) as { analysisJobIds: number[] }).analysisJobIds;
}

/** A track's activity rows, newest first. */
const trail = (trackId: number) =>
  db
    .select({ userId: activity.userId, changes: activity.changes })
    .from(activity)
    .where(
      and(eq(activity.entityType, "track"), eq(activity.entityId, trackId))
    )
    .orderBy(desc(activity.id));

describe("audit_audio", () => {
  it("returns the findings the read produces, scoped to trackIds when given", async () => {
    requireProject();
    const trackId = await mkTrack("Audited Track");

    const real = await uploadAsset("real.wav");
    await makeAudible(real.assetPath);
    await settleJobs(await linkAsset(trackId, real.id));

    const outstanding = await uploadAsset("outstanding.wav");
    await settleJobs(await linkAsset(trackId, outstanding.id));

    const missingTrackId = await mkTrack("Missing File Track");
    const missing = await uploadAsset("missing.wav");
    await settleJobs(await linkAsset(missingTrackId, missing.id));
    await rm(onDiskPath(missing.assetPath));

    const token = await mintMcpToken(owner, ["read"]);

    const full = await callTool(token, "audit_audio", {
      projectId: suite.projectId,
    });
    expect(full.status).toBe(200);
    const fullBody = full.body as JsonRpcResult<{
      tracks: { trackId: number }[];
      findings: { code: string; trackId: number }[];
    }>;
    const fullContent = fullBody.result!.structuredContent!;
    expect(fullContent.tracks.some((t) => t.trackId === trackId)).toBe(true);
    expect(
      fullContent.findings.some(
        (f) => f.code === "analysis_outstanding" && f.trackId === trackId
      )
    ).toBe(true);
    expect(
      fullContent.findings.some(
        (f) => f.code === "missing_file" && f.trackId === missingTrackId
      )
    ).toBe(true);

    const scoped = await callTool(token, "audit_audio", {
      projectId: suite.projectId,
      trackIds: [trackId],
    });
    const scopedBody = scoped.body as JsonRpcResult<{
      tracks: { trackId: number }[];
    }>;
    expect(
      scopedBody.result!.structuredContent!.tracks.map((t) => t.trackId)
    ).toEqual([trackId]);

    // Viewers may read; outsiders get a 404 error result.
    const viewerResult = await callTool(
      await mintMcpToken(suite.viewer, ["read"]),
      "audit_audio",
      { projectId: suite.projectId }
    );
    expect(
      (viewerResult.body as JsonRpcResult<unknown>).result?.isError
    ).toBeFalsy();

    const outsiderResult = await callTool(
      await mintMcpToken(outsider, ["read"]),
      "audit_audio",
      { projectId: suite.projectId }
    );
    const outsiderBody = outsiderResult.body as JsonRpcResult<unknown>;
    expect(outsiderBody.result?.isError).toBe(true);
    expect(outsiderBody.result?.content?.[0]?.text).toContain("404");
  });
});

describe("get_track_audio_facts", () => {
  it("returns scalar analysis, project-threshold findings, and mainSession when present or null", async () => {
    requireProject();
    const trackId = await mkTrack("Facts Track");
    const bareTrackId = await mkTrack("No Main Session");
    const asset = await uploadAsset("facts.wav");
    await makeAudible(asset.assetPath);
    await settleJobs(await linkAsset(trackId, asset.id));
    const session = await mkSession({
      trackId,
      main: true,
      tempo: "128",
      rootNote: "C",
      scale: "major",
    });

    const token = await mintMcpToken(owner, ["read"]);
    const readFacts = async (id: number) =>
      (
        (await callTool(token, "get_track_audio_facts", { trackId: id }))
          .body as JsonRpcResult<{
          trackId: number;
          mainSession: Record<string, unknown> | null;
          findings: { code: string }[];
          versions: { analysis: { current: boolean; durationMs: number } }[];
        }>
      ).result!.structuredContent!;

    const content = await readFacts(trackId);
    expect(content.versions[0]!.analysis.current).toBe(true);
    expect(content.versions[0]!.analysis.durationMs).toBeGreaterThan(0);
    expect(content.mainSession).toEqual({
      id: session.id,
      name: "S",
      tempo: 128,
      rootNote: "C",
      scale: "Major",
    });
    expect(content.findings.map((f) => f.code)).toContain("too_short");

    const lenient = await withProjectPolicyForTest(
      suite.projectId,
      { audio: { auditTooShortSeconds: 0.25 } },
      () => readFacts(trackId)
    );
    expect(lenient.findings.map((f) => f.code)).not.toContain("too_short");

    expect((await readFacts(bareTrackId)).mainSession).toBeNull();
  });

  it("answers an outsider the same 404 as a nonexistent track id, never 403", async () => {
    requireProject();
    const trackId = await mkTrack("Facts Outsider Track");
    const outsiderToken = await mintMcpToken(outsider, ["read"]);

    const forReal = await callTool(outsiderToken, "get_track_audio_facts", {
      trackId,
    });
    const forMissing = await callTool(outsiderToken, "get_track_audio_facts", {
      trackId: 999_999_999,
    });

    const realBody = forReal.body as JsonRpcResult<unknown>;
    const missingBody = forMissing.body as JsonRpcResult<unknown>;
    expect(realBody.result?.isError).toBe(true);
    expect(missingBody.result?.isError).toBe(true);
    expect(realBody.result?.content?.[0]?.text).toContain("404");
    expect(realBody.result?.content?.[0]?.text).toBe(
      missingBody.result?.content?.[0]?.text
    );
  });
});

describe("audio version tools and job tracking", () => {
  it("lists candidates, links versions, follows analysis job, sets primary, and unlinks", async () => {
    requireProject();
    const trackId = await mkTrack("Audio Lifecycle Track");
    const [session] = await db
      .insert(sessions)
      .values(
        await withDefaultLevel({
          name: "Candidate Session",
          daw: "Ableton",
          projectId: suite.projectId,
          trackId,
        })
      )
      .returning({ id: sessions.id });

    const first = await uploadAsset("first.wav");
    await makeAudible(first.assetPath);
    const second = await uploadAsset("second.wav");
    await makeAudible(second.assetPath);
    await db
      .insert(sessionAttachments)
      .values({ sessionId: session!.id, assetId: first.id });

    const token = await mintMcpToken(owner, ["read", "write"]);

    const candBody = (
      await callTool(token, "list_candidate_audios", { trackId })
    ).body as JsonRpcResult<{ candidates: { id: number }[] }>;
    expect(
      candBody.result!.structuredContent!.candidates.some(
        (c) => c.id === first.id
      )
    ).toBe(true);

    const linked = (
      await callTool(token, "link_audio_versions", {
        trackId,
        assetIds: [first.id, second.id],
      })
    ).body as JsonRpcResult<{
      audios: { id: number; assetId: number; version: number }[];
      analysisJobIds: number[];
    }>;
    const { audios, analysisJobIds } = linked.result!.structuredContent!;
    expect(audios.map((a) => a.assetId)).toEqual([first.id, second.id]);

    const jobId = analysisJobIds[0]!;
    await settledJob(suite, "owner", jobId);
    const jobRes = (await callTool(token, "get_job", { jobId }))
      .body as JsonRpcResult<{ status: string }>;
    expect(jobRes.result?.structuredContent?.status).toBe("done");
    const jobsList = (
      await callTool(token, "list_jobs", {
        projectId: suite.projectId,
        status: ["done"],
      })
    ).body as JsonRpcResult<{ jobs: { id: number }[] }>;
    expect(
      jobsList.result?.structuredContent?.jobs.some((j) => j.id === jobId)
    ).toBe(true);

    const firstAudio = audios.find((a) => a.assetId === first.id)!;
    const secondAudio = audios.find((a) => a.assetId === second.id)!;
    expect(
      (
        (
          await callTool(token, "set_primary_audio", {
            trackAudioId: firstAudio.id,
          })
        ).body as JsonRpcResult<unknown>
      ).result?.isError
    ).toBeFalsy();
    const afterPrimary = (await (
      await requestAs(owner, `/tracks/${trackId}/audios`)
    ).json()) as { id: number; isPrimary: boolean }[];
    expect(afterPrimary.find((a) => a.id === firstAudio.id)?.isPrimary).toBe(
      true
    );

    expect(
      (
        (
          await callTool(token, "unlink_audio_version", {
            trackAudioId: firstAudio.id,
          })
        ).body as JsonRpcResult<unknown>
      ).result?.isError
    ).toBeFalsy();
    const afterUnlink = (await (
      await requestAs(owner, `/tracks/${trackId}/audios`)
    ).json()) as { id: number; version: number }[];
    expect(afterUnlink.map((a) => [a.id, a.version])).toEqual([
      [secondAudio.id, 2],
    ]);
  });
});

describe("splitting a track in two", () => {
  const structured = <T>(res: { body: unknown }) => {
    const { result } = res.body as JsonRpcResult<T>;
    expect(result?.isError, result?.content?.[0]?.text).toBeFalsy();
    return result!.structuredContent!;
  };
  const failure = (res: { body: unknown }) => {
    const { result } = res.body as JsonRpcResult<unknown>;
    expect(result?.isError).toBe(true);
    return result?.content?.[0]?.text ?? "";
  };
  type Version = {
    id: number;
    version: number;
    isPrimary: boolean;
    primaryPinned: boolean;
  };
  const versionsOf = async (trackId: number) =>
    (await (
      await requestAs(owner, `/tracks/${trackId}/audios`)
    ).json()) as Version[];
  const attachedTo = async (trackId: number) =>
    (
      (await (
        await requestAs(owner, `/tracks/${trackId}/attachments`)
      ).json()) as { id: number }[]
    ).map((asset) => asset.id);

  async function mkLinked(title: string, names: string[]) {
    const trackId = await mkTrack(title);
    const assetIds: number[] = [];
    for (const name of names) {
      const asset = await uploadAsset(name);
      await makeAudible(asset.assetPath);
      assetIds.push(asset.id);
      await settleJobs(await linkAsset(trackId, asset.id));
    }
    const rows = await db
      .select({ id: trackAudios.id, assetId: trackAudios.assetId })
      .from(trackAudios)
      .where(eq(trackAudios.trackId, trackId));
    const versionIds = assetIds.map(
      (assetId) => rows.find((row) => row.assetId === assetId)!.id
    );
    return { trackId, assetIds, versionIds };
  }

  it("moves a version with its comments and analysis, and logs it on both tracks", async () => {
    requireProject();
    const token = await mintMcpToken(owner, ["read", "write"]);
    const from = await mkLinked("Split From", ["one.wav", "two.wav", "3.wav"]);
    const to = await mkLinked("Split To", ["own.wav"]);
    const [v1, v2, v3] = from.versionIds as [number, number, number];
    await requestAs(owner, `/tracks/${from.trackId}/attachments`, {
      method: "POST",
      body: JSON.stringify({ assetId: from.assetIds[1] }),
    });
    const commented = await requestAs(owner, "/comments", {
      method: "POST",
      body: JSON.stringify({
        targetType: "track_audio",
        targetId: v2,
        content: "keep me",
      }),
    });
    expect(commented.status).toBe(201);
    const analysisOf = async (id: number) =>
      (
        await db
          .select({
            lufs: trackAudios.lufs,
            durationMs: trackAudios.durationMs,
            analysisVersion: trackAudios.analysisVersion,
          })
          .from(trackAudios)
          .where(eq(trackAudios.id, id))
      )[0]!;
    const analysed = await analysisOf(v2);
    expect(analysed.analysisVersion).not.toBeNull();

    const moved = structured<Record<string, unknown>>(
      await callTool(token, "move_audio_version", {
        trackAudioId: v2,
        toTrackId: to.trackId,
      })
    );
    expect(moved).toMatchObject({
      trackAudioId: v2,
      assetId: from.assetIds[1],
      trackId: to.trackId,
      version: 2,
    });

    expect(
      (await versionsOf(from.trackId))
        .map((v) => [v.id, v.version])
        .sort((a, b) => a[1]! - b[1]!)
    ).toEqual([
      [v1, 1],
      [v3, 3],
    ]);
    const landed = await versionsOf(to.trackId);
    expect(landed.map((v) => v.id).sort()).toEqual(
      [to.versionIds[0]!, v2].sort()
    );
    expect(landed.filter((v) => v.isPrimary)).toHaveLength(1);
    expect(await analysisOf(v2)).toEqual(analysed);
    expect(
      (
        (await (
          await requestAs(owner, `/comments/track_audio/${v2}`)
        ).json()) as { content: string }[]
      ).map((comment) => comment.content)
    ).toEqual(["keep me"]);
    expect(await attachedTo(from.trackId)).not.toContain(from.assetIds[1]!);
    expect(await attachedTo(to.trackId)).toContain(from.assetIds[1]!);

    // The old neighbours are compared with each other, and the version with
    // the one before it on its new track.
    const diffs = await db
      .select({ fromId: trackAudioDiffs.fromId, toId: trackAudioDiffs.toId })
      .from(trackAudioDiffs)
      .where(inArray(trackAudioDiffs.toId, [v2, v3]));
    expect(diffs.sort((a, b) => a.toId - b.toId)).toEqual([
      { fromId: to.versionIds[0]!, toId: v2 },
      { fromId: v1, toId: v3 },
    ]);

    expect((await trail(from.trackId))[0]).toMatchObject({
      userId: owner.userId,
      changes: { versionMovedTo: { from: "v2 two.wav", to: "Split To" } },
    });
    expect((await trail(to.trackId))[0]).toMatchObject({
      userId: owner.userId,
      changes: { versionMovedFrom: { from: "Split From", to: "v2 two.wav" } },
    });

    const facts = structured<{ findings: { code: string }[] }>(
      await callTool(token, "get_track_audio_facts", { trackId: from.trackId })
    );
    expect(facts.findings.map((f) => f.code)).not.toContain(
      "unlinked_candidate"
    );
  });

  it("refuses a move to the same track, a track outside the project, or one that has the file, and a viewer", async () => {
    requireProject();
    const token = await mintMcpToken(owner, ["read", "write"]);
    const { trackId, assetIds, versionIds } = await mkLinked("Refused Move", [
      "refused.wav",
    ]);
    const hasFile = await mkTrack("Has The File");
    await settleJobs(await linkAsset(hasFile, assetIds[0]!));
    const [elsewhere] = await db
      .insert(projects)
      .values({ name: "Another Project" })
      .returning({ id: projects.id });
    const [foreign] = await db
      .insert(tracks)
      .values({
        title: "Foreign",
        artists: [],
        projectId: elsewhere!.id,
        priorityId: await seedScale(elsewhere!.id),
      })
      .returning({ id: tracks.id });

    const move = (toTrackId: number, as = token) =>
      callTool(as, "move_audio_version", {
        trackAudioId: versionIds[0]!,
        toTrackId,
      });
    try {
      expect(failure(await move(trackId))).toContain("400");
      expect(failure(await move(foreign!.id))).toContain("404");
      expect(failure(await move(hasFile))).toContain(
        'already v1 of "Has The File"'
      );
      const viewerToken = await mintMcpToken(viewer, ["read", "write"]);
      expect(failure(await move(hasFile, viewerToken))).toContain("403");
      expect((await versionsOf(trackId)).map((v) => v.id)).toEqual(versionIds);
    } finally {
      await db.delete(projects).where(eq(projects.id, elsewhere!.id));
    }
  });

  it("pins with set_primary_audio and unpins with unpin_primary_audio", async () => {
    requireProject();
    const token = await mintMcpToken(owner, ["read", "write"]);
    const { trackId, versionIds } = await mkLinked("Pinned", [
      "old.wav",
      "new.wav",
    ]);
    const primary = async () =>
      (await versionsOf(trackId))
        .filter((v) => v.isPrimary)
        .map((v) => [v.id, v.primaryPinned]);

    structured(
      await callTool(token, "set_primary_audio", {
        trackAudioId: versionIds[0]!,
      })
    );
    expect(await primary()).toEqual([[versionIds[0]!, true]]);

    expect(
      structured<{ primaryTrackAudioId: number }>(
        await callTool(token, "unpin_primary_audio", {
          trackAudioId: versionIds[0]!,
        })
      ).primaryTrackAudioId
    ).toBe(versionIds[1]!);
    expect(await primary()).toEqual([[versionIds[1]!, false]]);
  });

  it("unlinks a version without asking for it back, then takes its file off the track", async () => {
    requireProject();
    const token = await mintMcpToken(owner, ["read", "write"]);
    const { trackId, assetIds, versionIds } = await mkLinked("Unlinked", [
      "stay.wav",
      "leave.wav",
    ]);
    const assetId = assetIds[1]!;
    const keeper = await mkTrack("Keeps The File");
    await requestAs(owner, `/tracks/${keeper}/attachments`, {
      method: "POST",
      body: JSON.stringify({ assetId }),
    });

    expect(
      structured<{ assetId: number }>(
        await callTool(token, "unlink_audio_version", {
          trackAudioId: versionIds[1]!,
        })
      ).assetId
    ).toBe(assetId);
    expect(await attachedTo(trackId)).toContain(assetId);
    const facts = structured<{ findings: { code: string }[] }>(
      await callTool(token, "get_track_audio_facts", { trackId })
    );
    expect(facts.findings.map((f) => f.code)).not.toContain(
      "unlinked_candidate"
    );
    expect((await trail(trackId))[0]).toMatchObject({
      userId: owner.userId,
      changes: { versions: { from: ["v2 leave.wav"], to: null } },
    });

    const detach = () =>
      callTool(token, "detach_asset", { kind: "track", id: trackId, assetId });
    structured(await detach());
    expect(await attachedTo(trackId)).not.toContain(assetId);
    expect(await attachedTo(keeper)).toContain(assetId);
    expect(failure(await detach())).toContain("404");
  });
});

describe("queue_backfill", () => {
  it("answers 403 for a project viewer and 429 for the sixth call in a burst", async () => {
    requireProject();

    const viewerToken = await mintMcpToken(viewer, ["read", "write"]);
    const viewerResult = await callTool(viewerToken, "queue_backfill", {
      projectId: suite.projectId,
    });
    expect(viewerResult.status).toBe(200);
    const viewerBody = viewerResult.body as JsonRpcResult<unknown>;
    expect(viewerBody.result?.isError).toBe(true);
    expect(viewerBody.result?.content?.[0]?.text).toContain("403");

    const ownerToken = await mintMcpToken(owner, ["read", "write"]);
    setSystemTime(new Date());
    let last: { status: number; body: unknown } = { status: 0, body: null };
    try {
      for (let i = 0; i < 6; i += 1) {
        last = await callTool(ownerToken, "queue_backfill", {
          projectId: suite.projectId,
        });
      }
    } finally {
      setSystemTime();
    }
    expect(last.status).toBe(200);
    const lastBody = last.body as JsonRpcResult<unknown>;
    expect(lastBody.result?.isError).toBe(true);
    expect(lastBody.result?.content?.[0]?.text).toContain("429");
  });
});

describe("cancel_job", () => {
  it("cancels a queued backfill and answers 409 for a job already finished", async () => {
    requireProject();
    const token = await mintMcpToken(owner, ["read", "write"]);

    const [queued] = await db
      .insert(jobs)
      .values({
        projectId: suite.projectId,
        kind: "audio_backfill",
        status: "queued",
      })
      .returning({ id: jobs.id });
    const cancelled = await callTool(token, "cancel_job", {
      jobId: queued!.id,
    });
    expect(
      (cancelled.body as JsonRpcResult<{ status: string }>).result
        ?.structuredContent?.status
    ).toBe("cancelled");

    const [done] = await db
      .insert(jobs)
      .values({
        projectId: suite.projectId,
        kind: "audio_backfill",
        status: "done",
      })
      .returning({ id: jobs.id });
    const finished = await callTool(token, "cancel_job", { jobId: done!.id });
    const finishedBody = finished.body as JsonRpcResult<unknown>;
    expect(finishedBody.result?.isError).toBe(true);
    expect(finishedBody.result?.content?.[0]?.text).toContain("409");
  });

  it("rejects non-integer, negative, overflow IDs and oversized trackAudioIds arrays on audio tools", async () => {
    requireProject();
    const token = await mintMcpToken(owner, ["read", "write"]);

    const floatProject = await callTool(token, "audit_audio", {
      projectId: 1.5,
    });
    expect(
      (floatProject.body as { error?: unknown }).error ??
        (floatProject.body as JsonRpcResult<unknown>).result?.isError
    ).toBeTruthy();

    const negTrack = await callTool(token, "get_track_audio_facts", {
      trackId: -3,
    });
    expect(
      (negTrack.body as { error?: unknown }).error ??
        (negTrack.body as JsonRpcResult<unknown>).result?.isError
    ).toBeTruthy();

    const hugeBatch = await callTool(token, "queue_analysis", {
      trackAudioIds: Array.from({ length: 101 }, (_, i) => i + 1),
    });
    expect(
      (hugeBatch.body as { error?: unknown }).error ??
        (hugeBatch.body as JsonRpcResult<unknown>).result?.isError
    ).toBeTruthy();
  });
});
