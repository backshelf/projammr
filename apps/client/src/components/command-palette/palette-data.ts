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

type UserReads = {
  projects: MyProject[] | ActionError;
  me: Me | ActionError;
  notes: NoteSummary[] | ActionError;
};

type ProjectReads = {
  detail: Project | ActionError;
  collections: CollectionSummary[] | ActionError;
  tracks: TrackSummary[] | ActionError;
  sessions: SessionSummary[] | ActionError;
  statuses: Status[] | ActionError;
  repos: Repo[] | ActionError;
};

/** Answers that mean the viewer may no longer read the thing at all. */
const REFUSED = new Set([401, 403, 404]);

/**
 * The reads to show after a reload: each fresh answer, except that a read which
 * failed without being refused (offline, a server error) keeps the last one.
 */
function keepLastGood<T extends object>(next: T, previous: T | undefined): T {
  if (!previous) return next;
  const merged = { ...next };
  for (const key of Object.keys(next) as (keyof T)[]) {
    const value = next[key];
    if (isActionError(value) && !REFUSED.has(value.status ?? 0)) {
      merged[key] = previous[key];
    }
  }
  return merged;
}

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

async function readUser(): Promise<UserReads> {
  const [projects, me, notes] = await Promise.all([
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
  return { projects, me, notes };
}

function userPaletteData({ projects, me, notes }: UserReads): UserPaletteData {
  return {
    projects: isActionError(projects)
      ? []
      : projects
          .toSorted((a, b) => Number(!!a.archivedAt) - Number(!!b.archivedAt))
          .map((p) => ({
            id: p.id,
            name: p.name,
            trackCount: p.trackCount,
            artwork: p.image
              ? { assetPath: p.image, accentHue: null, accentChroma: null }
              : null,
          })),
    notes: isActionError(notes)
      ? []
      : notes.map((note) => ({
          id: note.id,
          title: note.title,
          preview: note.preview,
          pinned: note.pinned,
          track: note.track,
        })),
    isAdmin: !isActionError(me) && me.instanceRole === "admin",
  };
}

async function readProject(projectId: number): Promise<ProjectReads> {
  const path = { id: String(projectId) };
  const [detail, collections, tracks, sessions, statuses, repos] =
    await Promise.all([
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
  return { detail, collections, tracks, sessions, statuses, repos };
}

function projectPaletteData(
  projectId: number,
  reads: ProjectReads
): ProjectPaletteData {
  const { detail } = reads;
  const collections = isActionError(reads.collections) ? [] : reads.collections;
  const tracks = isActionError(reads.tracks) ? [] : reads.tracks;
  const sessions = isActionError(reads.sessions) ? [] : reads.sessions;
  const statuses = isActionError(reads.statuses) ? [] : reads.statuses;
  const repos = isActionError(reads.repos) ? [] : reads.repos;

  const projectArtwork = isActionError(detail) ? null : detail.artwork;
  const statusById = new Map<number, PaletteStatus>(
    statuses.map((s) => [
      s.id,
      { name: s.name, colourHex: s.colourHex, percentage: s.percentage },
    ])
  );
  const trackById = new Map(tracks.map((t) => [t.id, t]));

  return {
    hubProject: isActionError(detail)
      ? null
      : { id: detail.id, name: detail.name, role: detail.role },
    recents: {
      projectId,
      canEdit: !isActionError(detail) && roleSatisfies(detail.role, "editor"),
      // Archived collections go last, as the server ranks them in a search.
      collections: collections
        .toSorted((a, b) => Number(!!a.archivedAt) - Number(!!b.archivedAt))
        .map((c) => ({
          id: c.id,
          title: c.title,
          trackCount: c.trackCount,
          releaseDate: c.releaseDate,
          status:
            c.statusId != null ? (statusById.get(c.statusId) ?? null) : null,
          archived: c.archivedAt !== null,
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

export type PaletteLoader = (
  projectId: number | null
) => Promise<PaletteLoadedData>;

/**
 * A loader for the command palette's lightweight index, read through
 * same-origin `browserApi` endpoints. Every call asks the server again, joining
 * a read already on its way. The loader remembers each read's last good answer,
 * so it belongs to one signed-in shell and must not outlive it.
 */
export function createPaletteLoader(): PaletteLoader {
  let user: UserReads | undefined;
  const projects = new Map<number, ProjectReads>();
  let userInFlight: Promise<UserReads> | null = null;
  const projectsInFlight = new Map<number, Promise<ProjectReads>>();

  const loadUser = () =>
    (userInFlight ??= readUser()
      .then((next) => (user = keepLastGood(next, user)))
      .finally(() => {
        userInFlight = null;
      }));

  const loadProject = (projectId: number) => {
    const pending = projectsInFlight.get(projectId);
    if (pending) return pending;
    const promise = readProject(projectId)
      .then((next) => {
        const reads = keepLastGood(next, projects.get(projectId));
        projects.set(projectId, reads);
        return reads;
      })
      .finally(() => projectsInFlight.delete(projectId));
    projectsInFlight.set(projectId, promise);
    return promise;
  };

  return async (projectId) => {
    const [userReads, projectReads] = await Promise.all([
      loadUser(),
      projectId === null ? null : loadProject(projectId),
    ]);
    return assemblePaletteData(
      userPaletteData(userReads),
      projectId === null || projectReads === null
        ? null
        : projectPaletteData(projectId, projectReads)
    );
  };
}
