"use client";

import {
  type BulkSelection,
  ENTITY_API,
  type MovePreview,
} from "@/entities/api";
import { browserApi } from "@/lib/browser-api";
import type { VersionToPlay } from "@/lib/policies/playback";
import {
  type FeedQuery,
  type HeatmapFilters,
  myHeatmap,
  myMachines,
  myProjects,
  projectFeed,
  projectHeatmap,
} from "@/lib/shared-reads";
import {
  isActionError,
  toActionResult,
} from "@workspace/api/lib/action-result";
import {
  ActionError,
  Asset,
  CollectionPrimaryAudios,
  CollectionTrackSummary,
  GetSession,
  HeatmapDay,
  Job,
  MachineList,
  MachinePresence,
  MyProject,
  PlayableAudio,
  PlayableTrackAudio,
  PlayableTracks,
  ProjectFeed,
  ProjectToday,
  ProjectSave,
  Repo,
  TrackSession,
  SessionCommit,
  SessionSave,
  SessionSaveDiff,
  TableEntityKind,
  TrackAudioDiff,
  TracksPageQuery,
  TrackSummary,
  UserHeatmapDay,
} from "@workspace/api/api";
import type { MeasureName } from "@workspace/api/lib/enums";
import type { DeepDiff } from "@workspace/session-diff";
import type { Arrangement } from "@workspace/session-diff/arrangement";
import type { SessionBranch } from "@workspace/ui/lib/commit-log";

export type { HeatmapFilters };

/*
 * Reads issued from the browser during an interaction — expanding a row,
 * opening a disclosure, drawing a waveform. They go straight to the API rather
 * than through a server action so the response is one hop, not a round trip
 * through the Next server that re-renders the tree.
 */

/**
 * A track's full session rows, fetched when its sub-rows are expanded. The
 * track listing carries only the session fields it renders, so the table has
 * no file paths, counts or timestamps to show until this resolves.
 */
export const clientGetTrackSessions = async (
  trackId: number
): Promise<TrackSession[] | ActionError> => {
  const res = await browserApi.GET("/api/tracks/{id}/sessions", {
    params: { path: { id: String(trackId) } },
  });

  return toActionResult(res, "Failed to load sets");
};

export const clientGetTrackAttachments = async (
  trackId: number
): Promise<Asset[] | ActionError> => {
  const res = await browserApi.GET("/api/tracks/{id}/attachments", {
    params: { path: { id: String(trackId) } },
  });

  return toActionResult(res, "Failed to load attachments");
};

/** A page of what happened in a project, or to one thing in it, newest first. */
export const clientGetProjectFeed = (
  projectId: number,
  query: FeedQuery
): Promise<ProjectFeed | ActionError> =>
  projectFeed(browserApi, projectId, query);

/** Every track with audio added since `since`, its newest version each. */
export const clientGetNewVersions = async (
  projectId: number,
  since: string
): Promise<ProjectToday["renders"] | ActionError> => {
  const res = await browserApi.GET("/api/projects/{id}/new-versions", {
    params: {
      path: { id: String(projectId) },
      query: { since: Date.parse(since) },
    },
  });

  return toActionResult(res, "Failed to load new versions");
};

/** Notes that the viewer has had the project home, as read at `readAt`, in
 *  front of them. Nothing on the page waits on it, so a failure is let go. */
export const clientRecordVisit = async (
  projectId: number,
  readAt: string
): Promise<void> => {
  await browserApi
    .PUT("/api/me/visits/{projectId}", {
      params: { path: { projectId } },
      body: { readAt: Date.parse(readAt) },
    })
    .catch(() => undefined);
};

/** One file by id, or null once it is gone. */
export const clientGetAsset = async (
  assetId: number
): Promise<Asset | null | ActionError> => {
  const res = await browserApi.GET("/api/assets/{id}", {
    params: { path: { id: String(assetId) } },
  });

  if (res.response.status === 404) return null;

  return toActionResult(res, "Failed to load file");
};

export const clientGetTrackAudios = async (
  trackId: number
): Promise<PlayableTrackAudio[] | ActionError> => {
  const res = await browserApi.GET("/api/tracks/{id}/audios", {
    params: { path: { id: String(trackId) } },
  });

  return toActionResult(res, "Failed to load versions");
};

/**
 * One of a track audio's lazily-served measures, by name — waveform peaks, a
 * stored spectrum, or any other entry in the server's measure registry — or
 * null while the server has none yet: it answers that with a 404 and queues
 * the analysis that will produce it. `T` is the caller's own knowledge of
 * which shape `measure` answers with; the route's schema is a union across
 * every registered measure, so nothing narrower connects the two here.
 */
export const clientGetTrackAudioMeasure = async <T>(
  trackAudioId: number,
  measure: MeasureName
): Promise<T | null | ActionError> => {
  const res = await browserApi.GET(
    "/api/track-audios/{id}/measures/{measure}",
    {
      params: { path: { id: String(trackAudioId), measure } },
    }
  );

  if (res.response.status === 404) return null;

  const result = await toActionResult<{ value: T }>(
    res,
    "Failed to load measure"
  );

  return isActionError(result) ? result : result.value;
};

/** The stored comparison between two versions of the same track, or null when
 *  none has been computed. Unlike a measure, a missing diff is a permanent
 *  answer rather than a queued job, so this is a plain, unretried read. */
export const clientGetTrackAudioDiff = async (
  trackAudioId: number,
  otherId: number
): Promise<TrackAudioDiff | null | ActionError> => {
  const res = await browserApi.GET("/api/track-audios/{id}/diff/{otherId}", {
    params: { path: { id: String(trackAudioId), otherId: String(otherId) } },
  });

  if (res.response.status === 404) return null;

  return toActionResult(res, "Failed to load diff");
};

/** One audio per track of a collection: the `version` each track plays. */
export const clientGetCollectionPrimaryAudios = async (
  collectionId: number,
  version: VersionToPlay
): Promise<CollectionPrimaryAudios | ActionError> => {
  const res = await browserApi.GET("/api/collections/{id}/audios/primary", {
    params: { path: { id: String(collectionId) }, query: { version } },
  });

  return toActionResult(res, "Failed to load collection audio");
};

/** A track listing as a view shows it: its filters, sort and grouping. */
export type TrackListQuery = Omit<TracksPageQuery, "page">;

/**
 * One audio per track to play, in order: the listing `query` describes, or the
 * tracks `ids` names. `from` is the track to start at.
 */
export const clientGetPlayableTracks = async (
  projectId: number,
  query: TrackListQuery & {
    version: VersionToPlay;
    ids?: string;
    from?: number;
  }
): Promise<PlayableTracks | ActionError> => {
  const res = await browserApi.GET("/api/projects/{id}/tracks/playable", {
    params: { path: { id: String(projectId) }, query },
  });

  return toActionResult(res, "Failed to load the tracks to play");
};

/**
 * Versions of a project's tracks by id, for a kept queue. One that has been
 * removed is left out, and a project that is gone answers none.
 */
export const clientGetPlayableVersions = async (
  projectId: number,
  ids: readonly number[]
): Promise<PlayableAudio[] | ActionError> => {
  const res = await browserApi.GET("/api/projects/{id}/audios/playable", {
    params: { path: { id: String(projectId) }, query: { ids: ids.join(",") } },
  });

  if (res.response.status === 404) return [];

  return toActionResult(res, "Failed to load the kept queue");
};

/**
 * The tracks under one collection, fetched when the sidebar's collection is
 * first expanded. Loading them lazily keeps a project's whole track list off
 * the critical path of every page render.
 */
export const clientGetCollectionTrackSummaries = async (
  collectionId: number
): Promise<CollectionTrackSummary[] | ActionError> => {
  const res = await browserApi.GET("/api/collections/{id}/tracks/summary", {
    params: { path: { id: String(collectionId) } },
  });

  return toActionResult(res, "Failed to load tracks");
};

/**
 * The projects the signed-in user belongs to, read in the browser when a
 * picker needs somewhere to move a row to.
 */
export const clientGetMyProjects = async (): Promise<
  MyProject[] | ActionError
> => myProjects(browserApi);

/**
 * The signed-in user's machines and shared "Not a bounce" files, read again
 * while the Machines section is on screen.
 */
export const clientGetMyMachines = async (): Promise<
  MachineList | ActionError
> => myMachines(browserApi);

/**
 * The custom field values moving `target` into `targetProjectId` would drop,
 * asked while the mover is still choosing: one row's, or a selection's in
 * `projectId`.
 */
export const clientPreviewMove = (
  kind: TableEntityKind,
  target: { id: number } | { selection: BulkSelection },
  projectId: number,
  targetProjectId: number
): Promise<MovePreview | ActionError> =>
  "selection" in target
    ? ENTITY_API[kind].bulkMovePreview(
        browserApi,
        projectId,
        target.selection,
        targetProjectId
      )
    : ENTITY_API[kind].movePreview(browserApi, target.id, targetProjectId);

/**
 * One collapsed read of the project's jobs: whatever is queued or running,
 * every failed row, and whatever finished within `recentMs`. `JobsProvider`
 * reads this as the stream's fallback while the event source is down, and it
 * is the same shape the stream's own `snapshot` event carries.
 */
export const clientGetProjectJobs = async (
  projectId: number,
  recentMs: number
): Promise<Job[] | ActionError> => {
  const res = await browserApi.GET("/api/projects/{id}/jobs", {
    params: { path: { id: String(projectId) }, query: { recentMs } },
  });

  return toActionResult<Job[]>(res, "Failed to load jobs");
};

/**
 * One job's current row, read directly rather than off the project's live
 * map: the fallback `useTrackedJob` reaches for once the map has loaded and
 * still does not carry the id it was handed — a job the server reused
 * already done, or one whose whole life fell between two fallback polls.
 */
export const clientGetJob = async (
  jobId: number
): Promise<Job | ActionError> => {
  const res = await browserApi.GET("/api/jobs/{id}", {
    params: { path: { id: String(jobId) } },
  });

  return toActionResult<Job>(res, "Failed to load the job");
};

/** Puts a failed job back on the queue with a clean attempt count. */
export const clientRetryJob = async (
  jobId: number
): Promise<Job | ActionError> => {
  const res = await browserApi.POST("/api/jobs/{id}/retry", {
    params: { path: { id: String(jobId) } },
  });

  return toActionResult<Job>(res, "Failed to retry the job");
};

/**
 * Cancels a job that has not finished. `null` for one that already had (a
 * 409): the event stream delivers its final row regardless, so there is
 * nothing left to apply here.
 */
export const clientCancelJob = async (
  jobId: number
): Promise<Job | ActionError | null> => {
  const res = await browserApi.POST("/api/jobs/{id}/cancel", {
    params: { path: { id: String(jobId) } },
  });

  if (res.response.status === 409) return null;

  return toActionResult<Job>(res, "Failed to cancel the job");
};

/** Deletes the project's failed jobs; queued, running and done ones stay. */
export const clientClearFailedJobs = async (
  projectId: number
): Promise<{ deleted: number } | ActionError> => {
  const res = await browserApi.DELETE("/api/projects/{id}/jobs/failed", {
    params: { path: { id: String(projectId) } },
  });

  return toActionResult<{ deleted: number }>(res, "Failed to clear jobs");
};

/**
 * A project's save-activity grid over `[from, to)`. Filters combine (all
 * optional) — the project page exposes collection/label/DAW, the track rail
 * pins `trackId`.
 */
export const clientGetProjectHeatmap = async (
  projectId: number,
  range: { from: number; to: number; tz: string },
  filters: HeatmapFilters = {}
): Promise<HeatmapDay[] | ActionError> =>
  projectHeatmap(browserApi, projectId, range, filters);

/**
 * A project's most recent saves, newest first, narrowed by the same filters
 * the heatmap takes so a grid and a feed drawn side by side describe the same
 * set of saves. `day` (a `YYYY-MM-DD` local date, read against `tz`) pins the
 * feed to one calendar day.
 */
export const clientGetProjectSaves = async (
  projectId: number,
  range: { limit: number; tz: string; day?: string; includeMeta?: boolean },
  filters: HeatmapFilters = {}
): Promise<ProjectSave[] | ActionError> => {
  const { includeMeta, ...restRange } = range;
  const res = await browserApi.GET("/api/projects/{id}/saves", {
    params: {
      path: { id: String(projectId) },
      query: {
        ...restRange,
        ...filters,
        ...(includeMeta === undefined
          ? {}
          : { includeMeta: includeMeta ? "true" : "false" }),
      },
    },
  });

  return toActionResult(res, "Failed to load saves");
};

/**
 * The signed-in user's save activity across every project they belong to,
 * over `[from, to)`. Unlike the project-scoped heatmap, each row also carries
 * how many distinct projects contributed to that day.
 */
export const clientGetMyHeatmap = async (range: {
  from: number;
  to: number;
  tz: string;
}): Promise<UserHeatmapDay[] | ActionError> => myHeatmap(browserApi, range);

/** Full detail for one session, lazy-loaded when the track Studio drawer opens. */
export const clientGetSession = async (
  sessionId: number
): Promise<GetSession | ActionError> => {
  const res = await browserApi.GET("/api/sessions/{id}", {
    params: { path: { id: String(sessionId) } },
  });

  return toActionResult(res, "Failed to load set");
};

/** Recorded saves for one session, newest first. Omits `meta` unless `includeMeta` is true. */
export const clientGetSessionSaves = async (
  sessionId: number,
  limit?: number,
  options: { includeMeta?: boolean } = {}
): Promise<SessionSave[] | ActionError> => {
  const res = await browserApi.GET("/api/sessions/{id}/saves", {
    params: {
      path: { id: String(sessionId) },
      query: {
        limit,
        includeMeta: options.includeMeta ? "true" : undefined,
      },
    },
  });

  return toActionResult(res, "Failed to load set saves");
};

/** Active branches for one session, `main` first then creation order. */
export const clientGetSessionBranches = async (
  sessionId: number
): Promise<SessionBranch[] | ActionError> => {
  const res = await browserApi.GET("/api/sessions/{id}/branches", {
    params: { path: { id: String(sessionId) } },
  });

  return toActionResult(res, "Failed to load set branches");
};

/** dit commits for one session (all active branches or one `branch`), newest first. */
export const clientGetSessionCommits = async (
  sessionId: number,
  options: { branch?: string; limit?: number; includeMeta?: boolean } = {}
): Promise<SessionCommit[] | ActionError> => {
  const res = await browserApi.GET("/api/sessions/{id}/commits", {
    params: {
      path: { id: String(sessionId) },
      query: {
        branch: options.branch,
        limit: options.limit,
        includeMeta: options.includeMeta ? "true" : undefined,
      },
    },
  });

  return toActionResult(res, "Failed to load set commits");
};

/**
 * Server-computed summary diff between two states (`save:<id>` or
 * `commit:<id>`) of a session, fetched on demand when comparing saves.
 */
export const clientGetSessionDiff = async (
  sessionId: number,
  options: { from?: string; to: string; signal?: AbortSignal }
): Promise<SessionSaveDiff | ActionError> => {
  const res = await browserApi.GET("/api/sessions/{id}/diff", {
    params: {
      path: { id: String(sessionId) },
      query: { from: options.from, to: options.to },
    },
    signal: options.signal,
  });

  return toActionResult(res, "Failed to load comparison diff");
};

/** Response body from `GET /api/sessions/{id}/deep-diff`. */
export type SessionDeepDiffResponse =
  | {
      status: "ok";
      fromSaveId: number;
      toSaveId: number;
      diff: DeepDiff;
    }
  | {
      status: "pruned";
      fromSaveId: number;
      toSaveId: number;
      reason: string;
      diff: null;
    }
  | {
      status: "unavailable";
      fromSaveId: number;
      toSaveId: number;
      reason: string;
      diff: null;
    };

/**
 * Structured deep diff between two states (`save:<id>` or `commit:<id>`) of a
 * session, lazily fetched on demand when a track disclosure is expanded.
 */
export const getSessionDeepDiff = async (
  sessionId: number,
  from: string,
  to: string,
  options?: { signal?: AbortSignal }
): Promise<SessionDeepDiffResponse | ActionError> => {
  const res = await browserApi.GET("/api/sessions/{id}/deep-diff", {
    params: {
      path: { id: String(sessionId) },
      query: { from, to },
    },
    signal: options?.signal,
  });

  return toActionResult<SessionDeepDiffResponse>(
    res,
    "Failed to load deep diff"
  );
};

/** Response body from `GET /api/sessions/{id}/arrangement`. */
export type SessionArrangementResponse =
  | {
      status: "ok";
      saveId: number;
      savedAt: string;
      newerSaves: boolean;
      arrangement: Arrangement;
      sessionClips?: number;
    }
  | { status: "no_content" }
  | {
      status: "unsupported_daw" | "raw" | "unavailable";
      saveId: number;
      savedAt: string;
    };

/** Where the clips and sections of a session's newest stored save sit. */
export const getSessionArrangement = async (
  sessionId: number,
  options?: { signal?: AbortSignal }
): Promise<SessionArrangementResponse | ActionError> => {
  const res = await browserApi.GET("/api/sessions/{id}/arrangement", {
    params: { path: { id: String(sessionId) } },
    signal: options?.signal,
  });

  return toActionResult<SessionArrangementResponse>(
    res,
    "Failed to load the arrangement"
  );
};

/** Online machines of the caller tracking/opening a session. */
export const clientGetSessionPresence = async (
  sessionId: number
): Promise<MachinePresence[]> => {
  const res = await browserApi.GET("/api/sessions/{id}/presence", {
    params: { path: { id: String(sessionId) } },
  });

  const result = await toActionResult<{ machines: MachinePresence[] }>(
    res,
    "Failed to load set presence"
  );
  return isActionError(result) ? [] : result.machines;
};

/** dit repositories linked to a track's sessions. */
export const clientGetTrackRepos = async (
  trackId: number
): Promise<Repo[] | ActionError> => {
  const res = await browserApi.GET("/api/tracks/{id}/repos", {
    params: { path: { id: String(trackId) } },
  });

  return toActionResult(res, "Failed to load track repositories");
};

/** Project track summaries (for unassigned set triage). */
export const clientGetTrackSummaries = async (
  projectId: number
): Promise<TrackSummary[] | ActionError> => {
  const res = await browserApi.GET("/api/projects/{id}/tracks/summary", {
    params: { path: { id: String(projectId) } },
  });

  return toActionResult(res, "Failed to load tracks");
};
