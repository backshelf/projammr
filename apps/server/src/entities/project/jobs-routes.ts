import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import type { AuthedEnv } from "../../auth.js";
import { db } from "../../db/index.js";
import {
  memberRole,
  onMembershipInvalidated,
} from "../../db/queries/authorization.js";
import { clearFailedJobs, getProjectJobs } from "../../db/queries/jobs.js";
import { bulkDeletedSchema } from "../../db/queries/pagination.js";
import { enqueueAudioBackfill } from "../../db/queries/track-audios.js";
import { users } from "../../db/schema/auth.js";
import { rawJobStatusEnum } from "../../db/schema/enums.js";
import {
  type DescribedJob,
  jobSchema,
  queuedJobSchema,
} from "../../db/schema/jobs.js";
import { IDLE_TIMEOUT_SECONDS, shutdownSignal } from "../../lib/connections.js";
import { describer, idParam, respond, validator } from "../../lib/http.js";
import { subscribeProject } from "../../lib/job-events.js";
import { requireRole } from "../../middleware/authorize-project.js";
import { rateLimit } from "../../middleware/rate-limit.js";
import { entityTag } from "../shared.js";
import { project } from "./index.js";

const { describe, describeRaw } = describer(entityTag(project));

const app = new Hono<AuthedEnv>();

const jobsSchema = z.array(jobSchema);

/** How long a finished job stays in a new watcher's snapshot. */
const JOB_EVENTS_RECENT_MS = 10_000;

/**
 * Half the server's idle timeout, so a project whose jobs do not change never
 * leaves the stream quiet long enough for `Bun.serve` to close it.
 */
const JOB_EVENTS_PING_MS = (IDLE_TIMEOUT_SECONDS * 1000) / 2;

/**
 * Confirms an open SSE subscriber is still an active member of `projectId`
 * whose account has not been disabled or deleted.
 */
async function hasJobStreamAccess(
  userId: string,
  projectId: number
): Promise<boolean> {
  const [role, [user]] = await Promise.all([
    memberRole(userId, projectId),
    db
      .select({ disabledAt: users.disabledAt })
      .from(users)
      .where(eq(users.id, userId)),
  ]);
  return role != null && user != null && user.disabledAt == null;
}

app.post(
  "/:id/audio-backfill",
  describe(
    "Queue audio analysis for a project. Duration, waveform, loudness and " +
      "spectrum analysis for every one of the project's audio files whose " +
      "analysis is outstanding. Responds " +
      "with the job id as soon as the work is queued; poll GET /jobs/:id " +
      "for its progress.",
    {
      status: 202,
      schema: queuedJobSchema,
      description: "Backfill queued",
    },
    400,
    403
  ),
  idParam(),
  requireRole("admin"),
  rateLimit("audio-backfill"),
  async (c) => {
    const job = await enqueueAudioBackfill(c.req.valid("param").id, {
      createdBy: c.get("user").id,
    });

    return respond(c, queuedJobSchema, { jobId: job.id }, 202);
  }
);

const jobsQuerySchema = z.object({
  status: z
    .string()
    .optional()
    .transform((raw) => raw?.split(",").map((status) => status.trim()))
    .pipe(z.array(z.enum(rawJobStatusEnum)).optional()),
  recentMs: z.coerce.number().int().nonnegative().optional(),
});

app.get(
  "/:id/jobs",
  describe(
    "The project's background jobs, newest first. `status` narrows to a " +
      "comma-separated list of statuses. `recentMs` keeps done and cancelled " +
      "jobs only if they finished within that many milliseconds; failed jobs " +
      "stay until cleared.",
    { schema: jobsSchema, description: "Jobs for the project" },
    400
  ),
  idParam(),
  validator("query", jobsQuerySchema),
  async (c) => {
    const { status, recentMs } = c.req.valid("query");
    return respond(
      c,
      jobsSchema,
      await getProjectJobs(c.req.valid("param").id, {
        statuses: status,
        recentMs,
      })
    );
  }
);

app.get(
  "/:id/jobs/events",
  describeRaw(
    "A server-sent event stream of the project's jobs. It opens with a " +
      "`snapshot` event whose data is the jobs a watcher shows: queued, " +
      "running and failed jobs, and done or cancelled jobs that finished in " +
      "the last 10 s. Every change to one of the project's jobs follows as a " +
      "`job` event carrying the row, and a `ping` event arrives every " +
      `${JOB_EVENTS_PING_MS / 1000} s.`,
    {
      description: "`text/event-stream` of `snapshot`, `job` and `ping` events",
    },
    400
  ),
  idParam(),
  (c) => {
    const projectId = c.req.valid("param").id;
    const userId = c.get("user").id;
    const ends = [c.req.raw.signal, shutdownSignal];

    const response = streamSSE(c, async (stream) => {
      // A disconnect arrives as the request's signal or as the response body
      // being cancelled, as a server shutdown (`shutdownSignal`), or when the
      // subscriber's membership or account is revoked while connected.
      const closed = new Promise<void>((resolve) => stream.onAbort(resolve));
      let disconnected = false;
      const disconnect = () => {
        if (disconnected) return;
        disconnected = true;
        stream.abort();
      };
      for (const signal of ends) {
        signal.addEventListener("abort", disconnect, { once: true });
      }
      if (ends.some((signal) => signal.aborted)) disconnect();

      const verifyAccess = async (): Promise<boolean> => {
        if (disconnected || stream.aborted) return false;
        const ok = await hasJobStreamAccess(userId, projectId).catch(
          () => false
        );
        if (!ok) disconnect();
        return ok;
      };

      const send = (job: DescribedJob) => {
        if (disconnected || stream.aborted) return;
        void stream.writeSSE({
          event: "job",
          id: String(job.id),
          data: JSON.stringify(job),
        });
      };

      // Changes that land while the snapshot is read wait for it, so a watcher
      // applies them on top of the snapshot rather than under it.
      const early: DescribedJob[] = [];
      let snapshotSent = false;
      const unsubscribe = subscribeProject(projectId, (job) =>
        snapshotSent ? send(job) : early.push(job)
      );
      const unsubscribeInvalidation = onMembershipInvalidated(
        (invalidatedUserId, invalidatedProjectId) => {
          if (
            (invalidatedUserId == null || invalidatedUserId === userId) &&
            (invalidatedProjectId == null || invalidatedProjectId === projectId)
          ) {
            void verifyAccess();
          }
        }
      );

      let ping: ReturnType<typeof setInterval> | undefined;

      try {
        const snapshot = await getProjectJobs(projectId, {
          recentMs: JOB_EVENTS_RECENT_MS,
        });
        if (!(await verifyAccess())) return;

        await stream.writeSSE({
          event: "snapshot",
          data: JSON.stringify(snapshot),
        });
        snapshotSent = true;
        for (const job of early.splice(0)) {
          if (disconnected || stream.aborted) return;
          send(job);
        }

        // Arm the keepalive only after the initial snapshot has been written,
        // and re-verify access on each tick so out-of-band revocations close
        // the stream even if no local invalidation fired.
        if (!disconnected && !stream.aborted) {
          ping = setInterval(() => {
            void verifyAccess().then((ok) => {
              if (ok && !disconnected && !stream.aborted) {
                void stream.writeSSE({ event: "ping", data: "" });
              }
            });
          }, JOB_EVENTS_PING_MS);
        }

        await closed;
      } finally {
        if (ping) clearInterval(ping);
        unsubscribeInvalidation();
        unsubscribe();
        for (const signal of ends) {
          signal.removeEventListener("abort", disconnect);
        }
      }
    });

    // `streamSSE` sets `no-cache` on the context, and the response takes the
    // context's headers once the handler returns, so this overrides it.
    // Without `no-transform`, the client's `/api` rewrite gzips the stream and
    // holds every event until the compressor's buffer fills.
    c.header("Cache-Control", "no-cache, no-transform");
    return response;
  }
);

app.delete(
  "/:id/jobs/failed",
  describe(
    "Delete the project's failed jobs. Queued, running and finished jobs are left alone.",
    { schema: bulkDeletedSchema, description: "Failed jobs deleted" },
    400
  ),
  idParam(),
  async (c) => {
    const cleared = await clearFailedJobs(c.req.valid("param").id);
    return respond(c, bulkDeletedSchema, { deleted: cleared });
  }
);

export default app;
