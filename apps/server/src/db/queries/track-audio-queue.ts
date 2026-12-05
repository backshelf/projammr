import { eq, inArray, isNull, lt, or } from "drizzle-orm";
import { ANALYSIS_VERSION } from "@workspace/dsp/version";
import { db } from "../index.js";
import type { Job } from "../schema/jobs.js";
import { trackAudios, tracks } from "../schema/tracks.js";
import { enqueueJob, enqueueJobsOnce } from "./jobs.js";
import { projectPolicy } from "./project-policy.js";

/**
 * A track audio's analysis has fallen behind the package's current
 * `ANALYSIS_VERSION` — the one rule for "not yet analysed", read by every
 * lazy reader, the `audio_backfill` finder and the boot-time queue.
 */
export const outstandingAnalysis = or(
  isNull(trackAudios.analysisVersion),
  lt(trackAudios.analysisVersion, ANALYSIS_VERSION)
);

/** The same rule as {@link outstandingAnalysis}, for a version already read into memory. */
export function isOutstandingAnalysis(analysisVersion: number | null): boolean {
  return analysisVersion == null || analysisVersion < ANALYSIS_VERSION;
}

/**
 * Queues duration, waveform, loudness and spectrum analysis for track audios.
 * Returns as soon as the job rows exist — analysis decodes the whole file, far
 * more than a request should carry, so no read path ever waits for it. Audios
 * on a track that belongs to no project are skipped: a job is read through
 * its project, so there would be nobody to show it to.
 */
export async function enqueueAudioAnalysis(
  trackAudioIds: number[]
): Promise<Job[]> {
  if (trackAudioIds.length === 0) return [];

  const rows = await db
    .select({ subjectId: trackAudios.id, projectId: tracks.projectId })
    .from(trackAudios)
    .innerJoin(tracks, eq(tracks.id, trackAudios.trackId))
    .where(inArray(trackAudios.id, trackAudioIds));

  return enqueueJobsOnce(
    "audio_analysis",
    rows.flatMap(({ subjectId, projectId }) =>
      projectId == null ? [] : [{ subjectId, projectId }]
    )
  );
}

/**
 * Enqueues background audio analysis only for items whose project permits
 * automatic analysis (`projectPolicy(projectId).audio.autoAnalyse`).
 */
export async function maybeAutoEnqueueAudioAnalysis(
  items: readonly { id: number; projectId: number }[]
): Promise<void> {
  if (items.length === 0) return;
  const projectIds = [...new Set(items.map((item) => item.projectId))];
  const allowed = new Set<number>();
  await Promise.all(
    projectIds.map(async (projectId) => {
      if ((await projectPolicy(projectId)).audio.autoAnalyse) {
        allowed.add(projectId);
      }
    })
  );
  const ids = items
    .filter((item) => allowed.has(item.projectId))
    .map((item) => item.id);
  if (ids.length > 0) await enqueueAudioAnalysis(ids);
}

/**
 * Fills in a project's outstanding analysis: every track audio whose version
 * has fallen behind `ANALYSIS_VERSION`.
 *
 * Analysis is otherwise only queued when an audio is linked, which leaves rows
 * that predate that — or whose file was unreadable at the time, or whose
 * stored measurements predate a package change — without a current
 * measurement. This walks the project's audios directly so they can be filled
 * in deliberately, one job for the whole pass so its progress is a single
 * thing to poll.
 */
export async function enqueueAudioBackfill(
  projectId: number,
  { createdBy }: { createdBy?: string } = {}
): Promise<Job> {
  return enqueueJob({
    projectId,
    kind: "audio_backfill",
    subjectId: projectId,
    createdBy,
  });
}
