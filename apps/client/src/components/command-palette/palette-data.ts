"use client";

import type {
  PaletteNoteItem,
  PaletteProjectItem,
  PaletteRecents,
  PaletteSessionItem,
  PaletteStatus,
  PaletteTrackItem,
} from "@/components/command-palette/local-search";
import {
  settingResults,
  type SettingResult,
} from "@/components/command-palette/settings-results";
import type { HubProject } from "@/components/settings-hub/panes/types";
import { browserApi } from "@/lib/browser-api";
import { roleSatisfies } from "@/lib/roles";
import type {
  CollectionSummary,
  Me,
  MyProject,
  NoteSummary,
  Project,
  Repo,
  SessionSummary,
  Status,
  TrackSummary,
} from "@workspace/api/api";
import {
  isActionError,
  toActionResult,
  type ActionError,
} from "@workspace/api/lib/action-result";

/**
 * The project's full summary lists, newest first, which `CommandPaletteMount`
 * slices for empty-query recents while keeping the full lists for 0ms local
 * search. Tracks appear once and are reused for both recents and search.
 */
type UnslicedPaletteRecents = Omit<
  PaletteRecents,
  "tracks" | "sessions" | "indexTracks" | "indexSessions" | "notes" | "projects"
> & {
  tracks: (PaletteTrackItem & { archivedAt: string | null })[];
  sessions: (PaletteSessionItem & { archived: boolean })[];
};

export type PaletteLoadedData = {
  notes: readonly PaletteNoteItem[];
  projects: readonly PaletteProjectItem[];
  recents?: UnslicedPaletteRecents;
  settings: readonly SettingResult[];
};

type UserPaletteData = {
  notes: readonly PaletteNoteItem[];
  projects: readonly PaletteProjectItem[];
  isAdmin: boolean;
};

type ProjectPaletteData = {
  recents: UnslicedPaletteRecents;
  hubProject: HubProject | null;
};

let userCache: UserPaletteData | null = null;
let userInFlight: Promise<UserPaletteData> | null = null;
const projectCache = new Map<number, ProjectPaletteData>();
const projectInFlight = new Map<number, Promise<ProjectPaletteData>>();

async function safeGet<T>(
  request: Promise<{ data?: T; error?: unknown; response: Response }>,
  fallbackError: string
): Promise<T | ActionError> {
  try {
    return await toActionResult<T>(await request, fallbackError);
  } catch {
    return { error: fallbackError };
  }
}

async function fetchUserData(): Promise<UserPaletteData> {
  if (userCache) return userCache;
  if (userInFlight) return userInFlight;

  const promise = (async (): Promise<UserPaletteData> => {
    const [projectsResult, meResult, notesResult] = await Promise.all([
      safeGet<MyProject[]>(
        browserApi.GET("/api/me/projects"),
        "Failed to load projects"
      ),
      safeGet<Me>(browserApi.GET("/api/me"), "Failed to load account"),
      safeGet<NoteSummary[]>(
        browserApi.GET("/api/notes"),
        "Failed to load notes"
      ),
    ]);

    const allFailed =
      isActionError(projectsResult) &&
      isActionError(meResult) &&
      isActionError(notesResult);

    const projects: PaletteProjectItem[] = isActionError(projectsResult)
      ? []
      : projectsResult.map((p) => ({
          id: p.id,
          name: p.name,
          trackCount: p.trackCount,
          artwork: p.image
            ? { assetPath: p.image, accentHue: null, accentChroma: null }
            : null,
        }));

    const notes: PaletteNoteItem[] = isActionError(notesResult)
      ? []
      : notesResult.map((note) => ({
          id: note.id,
          title: note.title,
          preview: note.preview,
          pinned: note.pinned,
          track: note.track,
        }));

    const isAdmin =
      !isActionError(meResult) && meResult.instanceRole === "admin";

    const data: UserPaletteData = { notes, projects, isAdmin };
    if (!allFailed) {
      userCache = data;
    }
    return data;
  })().finally(() => {
    userInFlight = null;
  });

  userInFlight = promise;
  return promise;
}

async function fetchProjectData(
  projectId: number
): Promise<ProjectPaletteData> {
  const cached = projectCache.get(projectId);
  if (cached) return cached;
  const pending = projectInFlight.get(projectId);
  if (pending) return pending;

  const path = { id: String(projectId) };
  const promise = (async (): Promise<ProjectPaletteData> => {
    const [
      detail,
      collectionsResult,
      tracksResult,
      sessionsResult,
      statusesResult,
      reposResult,
    ] = await Promise.all([
      safeGet<Project>(
        browserApi.GET("/api/projects/{id}", { params: { path } }),
        "Failed to load project"
      ),
      safeGet<CollectionSummary[]>(
        browserApi.GET("/api/projects/{id}/collections/summary", {
          params: { path },
        }),
        "Failed to load collections"
      ),
      safeGet<TrackSummary[]>(
        browserApi.GET("/api/projects/{id}/tracks/summary", {
          params: { path },
        }),
        "Failed to load tracks"
      ),
      safeGet<SessionSummary[]>(
        browserApi.GET("/api/projects/{id}/sessions/summary", {
          params: { path },
        }),
        "Failed to load sessions"
      ),
      safeGet<Status[]>(
        browserApi.GET("/api/projects/{id}/statuses", { params: { path } }),
        "Failed to load statuses"
      ),
      safeGet<Repo[]>(
        browserApi.GET("/api/projects/{id}/repos", { params: { path } }),
        "Failed to load repositories"
      ),
    ]);

    const allFailed =
      isActionError(detail) &&
      isActionError(collectionsResult) &&
      isActionError(tracksResult) &&
      isActionError(sessionsResult) &&
      isActionError(statusesResult) &&
      isActionError(reposResult);

    const collections = isActionError(collectionsResult)
      ? []
      : collectionsResult;
    const tracks = isActionError(tracksResult) ? [] : tracksResult;
    const sessions = isActionError(sessionsResult) ? [] : sessionsResult;
    const statuses = isActionError(statusesResult) ? [] : statusesResult;
    const repos = isActionError(reposResult) ? [] : reposResult;

    const projectArtwork = isActionError(detail) ? null : detail.artwork;
    const statusById = new Map<number, PaletteStatus>(
      statuses.map((s) => [
        s.id,
        { name: s.name, colourHex: s.colourHex, percentage: s.percentage },
      ])
    );
    const trackById = new Map(tracks.map((t) => [t.id, t]));

    const data: ProjectPaletteData = {
      hubProject: isActionError(detail)
        ? null
        : { id: detail.id, name: detail.name, role: detail.role },
      recents: {
        projectId,
        canEdit: !isActionError(detail) && roleSatisfies(detail.role, "editor"),
        collections: collections.map((c) => ({
          id: c.id,
          title: c.title,
          trackCount: c.trackCount,
          releaseDate: c.releaseDate,
          status:
            c.statusId != null ? (statusById.get(c.statusId) ?? null) : null,
          artwork: c.artwork ?? null,
        })),
        tracks: tracks.map((t) => ({
          id: t.id,
          title: t.title,
          artists: t.artists,
          collectionTitle: t.collectionTitle ?? null,
          bpm: t.bpm,
          musicalKey: t.key,
          status:
            t.statusId != null ? (statusById.get(t.statusId) ?? null) : null,
          archivedAt: t.archivedAt,
          archived: t.archivedAt !== null,
          artwork: t.artwork ?? null,
        })),
        sessions: sessions.map((s) => {
          const parentTrack =
            s.trackId !== null ? trackById.get(s.trackId) : undefined;
          return {
            id: s.id,
            name: s.name,
            daw: s.daw,
            trackId: s.trackId,
            trackTitle: parentTrack?.title ?? null,
            archived: s.archived,
            artwork: parentTrack?.artwork ?? projectArtwork,
          };
        }),
        repos: repos.map((r) => ({ id: r.id, name: r.name })),
      },
    };

    if (!allFailed) {
      projectCache.set(projectId, data);
    }
    return data;
  })().finally(() => {
    projectInFlight.delete(projectId);
  });

  projectInFlight.set(projectId, promise);
  return promise;
}

function assemblePaletteData(
  user: UserPaletteData,
  project: ProjectPaletteData | null
): PaletteLoadedData {
  return {
    notes: user.notes,
    projects: user.projects,
    recents: project?.recents,
    settings: settingResults({
      isAdmin: user.isAdmin,
      project: project?.hubProject ?? null,
    }),
  };
}

/**
 * Returns the cached palette payload for `projectId` immediately when already
 * loaded, or `null` if it still needs to be fetched.
 */
export function getCachedPaletteData(
  projectId: number | null
): PaletteLoadedData | null {
  if (!userCache) return null;
  if (projectId === null) {
    return assemblePaletteData(userCache, null);
  }
  const project = projectCache.get(projectId);
  if (!project) return null;
  return assemblePaletteData(userCache, project);
}

/**
 * Fetches and caches the command palette's lightweight index for `projectId`
 * through same-origin `browserApi` endpoints.
 */
export async function loadPaletteData(
  projectId: number | null
): Promise<PaletteLoadedData> {
  const [user, project] = await Promise.all([
    fetchUserData(),
    projectId !== null ? fetchProjectData(projectId) : Promise.resolve(null),
  ]);
  return assemblePaletteData(user, project);
}

/** Clears the in-memory palette cache; intended for tests. */
export function clearPaletteDataCache(): void {
  userCache = null;
  userInFlight = null;
  projectCache.clear();
  projectInFlight.clear();
}
