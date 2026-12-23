import { CommandPaletteMount } from "@/components/command-palette/CommandPaletteMount";
import type {
  PaletteNoteItem,
  PaletteProjectItem,
  PaletteStatus,
} from "@/components/command-palette/local-search";
import { settingResults } from "@/components/command-palette/settings-results";
import { roleSatisfies } from "@/lib/roles";
import {
  cachedCollectionSummaries,
  cachedIsInstanceAdmin,
  cachedMyNotes,
  cachedMyProjects,
  cachedProject,
  cachedProjectRepos,
  cachedSessionSummaries,
  cachedStatuses,
  cachedTrackSummaries,
} from "@/lib/server-data";
import { isActionError } from "@workspace/api/lib/action-result";
import { cookies } from "next/headers";

/**
 * Mounts the palette with the current project's lightweight summaries (collections,
 * tracks, sessions, repos), the viewer's personal notes, sibling projects, and
 * reachable settings so keystroke 1 resolves locally in 0ms while deep server
 * search enriches asynchronously.
 */
export async function CommandPaletteRecents() {
  const cookieStore = await cookies();
  const currentProjectId = Number(
    cookieStore.get("currentProject")?.value ?? 0
  );
  const [projectsResult, isAdmin, notesResult] = await Promise.all([
    cachedMyProjects(),
    cachedIsInstanceAdmin(),
    cachedMyNotes(),
  ]);
  const projects = isActionError(projectsResult) ? [] : projectsResult;
  const project = projects.find((p) => p.id === currentProjectId);

  const paletteNotes: PaletteNoteItem[] = isActionError(notesResult)
    ? []
    : notesResult.map((note) => ({
        id: note.id,
        title: note.title,
        preview: note.preview,
        pinned: note.pinned,
        track: note.track,
      }));

  const paletteProjects: PaletteProjectItem[] = projects.map((p) => ({
    id: p.id,
    name: p.name,
    trackCount: p.trackCount,
    artwork: p.image
      ? { assetPath: p.image, accentHue: null, accentChroma: null }
      : null,
  }));

  if (!project) {
    return (
      <CommandPaletteMount
        notes={paletteNotes}
        projects={paletteProjects}
        settings={settingResults({ isAdmin, project: null })}
      />
    );
  }

  const [
    detail,
    collectionsResult,
    tracksResult,
    sessionsResult,
    statusesResult,
    reposResult,
  ] = await Promise.all([
    cachedProject(project.id),
    cachedCollectionSummaries(project.id),
    cachedTrackSummaries(project.id),
    cachedSessionSummaries(project.id),
    cachedStatuses(project.id),
    cachedProjectRepos(project.id),
  ]);

  const collections = isActionError(collectionsResult) ? [] : collectionsResult;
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

  return (
    <CommandPaletteMount
      notes={paletteNotes}
      projects={paletteProjects}
      recents={{
        projectId: project.id,
        canEdit: !isActionError(detail) && roleSatisfies(detail.role, "editor"),
        allTracks: tracks.map((t) => ({
          id: t.id,
          title: t.title,
          archived: t.archivedAt !== null,
        })),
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
      }}
      settings={settingResults({
        isAdmin,
        project: isActionError(detail)
          ? null
          : { id: detail.id, name: detail.name, role: detail.role },
      })}
    />
  );
}
