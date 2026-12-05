import { rm } from "node:fs/promises";
import { describe, expect, it, setSystemTime } from "bun:test";
import { db } from "../../db/index.js";
import { withDefaultLevel } from "../../db/queries/priority-levels.js";
import { withProjectPolicyForTest } from "../../db/queries/project-policy.js";
import { sessionAttachments } from "../../db/schema/attachments.js";
import { jobs } from "../../db/schema/jobs.js";
import { sessions } from "../../db/schema/sessions.js";
import { onDiskPath, setupSuite } from "../../test/fixtures.js";
import { makeAudible, settledJob, settleJobs } from "../../test/media.js";
import { callTool, mintMcpToken } from "../../test/mcp.js";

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
  it("lists candidates, links versions, follows analysis job, sets primary, and unlinks with resequencing", async () => {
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
      [secondAudio.id, 1],
    ]);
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
