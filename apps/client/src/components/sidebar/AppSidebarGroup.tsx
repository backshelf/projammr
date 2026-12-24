"use client";

import { SidebarNavLink } from "@/components/sidebar/SidebarNavLink";
import {
  SidebarCollections,
  SidebarRecentNotes,
  SidebarRecentTracks,
} from "@/components/sidebar/SidebarRecents";
import {
  SidebarSections,
  type SidebarSectionContent,
} from "@/components/sidebar/SidebarSections";
import { useCurrentRoute } from "@/hooks/use-current-route";
import { distinctArtwork } from "@/lib/art";
import { browserApi } from "@/lib/browser-api";
import { roleSatisfies } from "@/lib/roles";
import { settingsProjectId } from "@/lib/settings/href";
import {
  hrefFromParsedRoute,
  NEW_NOTE_HREF,
  noteHref,
  NOTES_HREF,
  noteTitle,
} from "@/lib/utils";
import type {
  CollectionSummary,
  NoteSummary,
  Project,
  ProjectToday,
  TrackSummary,
} from "@workspace/api/api";
import {
  isActionError,
  toActionResult,
  type ActionError,
} from "@workspace/api/lib/action-result";
import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarMenu,
  SidebarMenuItem,
  SidebarMenuSkeleton,
} from "@workspace/ui/components/sidebar";
import { useIsMobile } from "@workspace/ui/hooks/use-mobile";
import { usePathname } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";

type LoadedSidebarData =
  | {
      kind: "workspace";
      projectId: null;
      notes: NoteSummary[];
    }
  | {
      kind: "project-error";
      projectId: number;
    }
  | {
      kind: "project";
      projectId: number;
      projectImage: string | null;
      canEdit: boolean;
      collections: CollectionSummary[];
      tracks: TrackSummary[];
      notes: NoteSummary[];
      unassignedCount: number;
      missingSampleCount: number;
    };

const subscribeNoop = () => () => {};

function useHydrated(): boolean {
  return useSyncExternalStore(
    subscribeNoop,
    () => true,
    () => false
  );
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

function SidebarGroupsSkeleton({ hasProject }: { hasProject: boolean }) {
  return (
    <div
      data-slot="sidebar-groups-skeleton"
      aria-hidden
      className="flex flex-col gap-3.5 pt-2.5 pb-4"
    >
      <SidebarGroup>
        <SidebarGroupContent>
          <SidebarMenu>
            <SidebarMenuSkeleton showIcon />
            <SidebarMenuSkeleton showIcon />
            <SidebarMenuSkeleton showIcon />
          </SidebarMenu>
        </SidebarGroupContent>
      </SidebarGroup>
      {hasProject && (
        <SidebarGroup>
          <SidebarGroupContent>
            <SidebarMenu>
              <SidebarMenuSkeleton showIcon />
              <SidebarMenuSkeleton showIcon />
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      )}
    </div>
  );
}

/**
 * The desktop sidebar's sections for the active project (or personal notebook
 * when no project is selected). Fetching is gated behind the desktop viewport
 * check (`width >= 768px`) so phones never stream or request sidebar lists.
 */
export function AppSidebarGroup({
  currentProjectId = null,
}: {
  currentProjectId?: number | null;
}) {
  const hydrated = useHydrated();
  const isMobile = useIsMobile();
  const isDesktop = hydrated && !isMobile;

  const current = useCurrentRoute();
  const pathname = usePathname();

  const activeProjectId =
    current?.projectId ??
    settingsProjectId(pathname) ??
    currentProjectId ??
    null;

  const [state, setState] = useState<LoadedSidebarData | null>(null);

  useEffect(() => {
    if (!isDesktop) return;

    const controller = new AbortController();
    const { signal } = controller;

    async function load() {
      if (activeProjectId === null) {
        const allNotes = await safeGet<NoteSummary[]>(
          browserApi.GET("/api/notes", { signal }),
          "Failed to load notes"
        );
        if (signal.aborted) return;
        setState({
          kind: "workspace",
          projectId: null,
          notes: isActionError(allNotes) ? [] : allNotes,
        });
        return;
      }

      const path = { id: String(activeProjectId) };
      const projectPromise = safeGet<Project>(
        browserApi.GET("/api/projects/{id}", { params: { path }, signal }),
        "Failed to load project"
      );
      const collectionsPromise = safeGet<CollectionSummary[]>(
        browserApi.GET("/api/projects/{id}/collections/summary", {
          params: { path },
          signal,
        }),
        "Failed to load collections"
      );
      const tracksPromise = safeGet<TrackSummary[]>(
        browserApi.GET("/api/projects/{id}/tracks/summary", {
          params: { path },
          signal,
        }),
        "Failed to load tracks"
      );
      const notesPromise = safeGet<NoteSummary[]>(
        browserApi.GET("/api/notes", { signal }),
        "Failed to load notes"
      );
      const todayPromise = projectPromise.then((proj) =>
        !isActionError(proj) && roleSatisfies(proj.role, "editor")
          ? safeGet<ProjectToday>(
              browserApi.GET("/api/projects/{id}/today", {
                params: { path },
                signal,
              }),
              "Failed to load today"
            )
          : null
      );

      const [project, collections, allTracks, allNotes, today] =
        await Promise.all([
          projectPromise,
          collectionsPromise,
          tracksPromise,
          notesPromise,
          todayPromise,
        ]);

      if (signal.aborted) return;

      if (isActionError(collections)) {
        setState({ kind: "project-error", projectId: activeProjectId });
        return;
      }

      const canEdit =
        !isActionError(project) && roleSatisfies(project.role, "editor");
      const projectImage = isActionError(project) ? null : project.image;

      setState({
        kind: "project",
        projectId: activeProjectId,
        projectImage,
        canEdit,
        collections,
        tracks: isActionError(allTracks) ? [] : allTracks,
        notes: isActionError(allNotes) ? [] : allNotes,
        unassignedCount:
          today && !isActionError(today) ? today.unassignedSets.total : 0,
        missingSampleCount:
          today && !isActionError(today) ? today.missingSamples : 0,
      });
    }

    void load();

    return () => {
      controller.abort();
    };
  }, [isDesktop, activeProjectId, pathname]);

  if (!isDesktop || !state || state.projectId !== activeProjectId) {
    return <SidebarGroupsSkeleton hasProject={activeProjectId !== null} />;
  }

  if (state.kind === "workspace") {
    return (
      <nav aria-label="Workspace" className="flex flex-col gap-3.5 pt-2.5 pb-4">
        <SidebarSections
          sections={{
            notebook: notebookSection(state.notes),
          }}
        />
      </nav>
    );
  }

  if (state.kind === "project-error") {
    return (
      <p className="px-4 py-3 text-small text-ink-soft">
        Could not retrieve collections
      </p>
    );
  }

  const {
    projectId,
    projectImage,
    canEdit,
    collections,
    tracks: allTracks,
    notes: allNotes,
    unassignedCount,
    missingSampleCount,
  } = state;

  const tracks = allTracks.map((track) => ({
    id: track.id,
    label: track.title,
    href: hrefFromParsedRoute({ kind: "track", trackId: track.id }, projectId),
    swatch: distinctArtwork(track.artwork, projectImage),
    archivedAt: track.archivedAt,
  }));

  return (
    <nav aria-label="Project" className="flex flex-col gap-3.5 pt-2.5 pb-4">
      <SidebarSections
        sections={{
          collections: {
            label: "Collections",
            ...(canEdit
              ? {
                  hrefNew: hrefFromParsedRoute(
                    { kind: "collection-new" },
                    projectId
                  ),
                  newLabel: "New collection",
                }
              : {}),
            hrefAll: hrefFromParsedRoute({ kind: "collection-all" }, projectId),
            children: (
              <SidebarCollections
                collections={collections}
                projectId={projectId}
                projectImage={projectImage}
              />
            ),
          },
          tracks: {
            label: "Tracks",
            ...(canEdit
              ? {
                  hrefNew: hrefFromParsedRoute(
                    { kind: "track-new" },
                    projectId
                  ),
                  newLabel: "New track",
                }
              : {}),
            hrefAll: hrefFromParsedRoute({ kind: "track-all" }, projectId),
            children: (
              <SidebarRecentTracks
                tracks={tracks}
                hrefAll={hrefFromParsedRoute({ kind: "track-all" }, projectId)}
                allLabel="Show all tracks"
              />
            ),
          },
          ...(canEdit
            ? {
                studio: {
                  label: "Studio",
                  separator: true,
                  children: (
                    <SidebarMenu>
                      <SidebarMenuItem>
                        <SidebarNavLink
                          href={hrefFromParsedRoute(
                            { kind: "session-all" },
                            projectId
                          )}
                          className="flex items-center gap-2"
                        >
                          <span>DAW Sets</span>
                          {unassignedCount > 0 && (
                            <span className="ml-auto shrink-0 text-micro text-ink-faint tabular-nums">
                              {unassignedCount} unassigned
                            </span>
                          )}
                        </SidebarNavLink>
                      </SidebarMenuItem>
                      <SidebarMenuItem>
                        <SidebarNavLink
                          href={hrefFromParsedRoute(
                            { kind: "plugins" },
                            projectId
                          )}
                        >
                          Plugins
                        </SidebarNavLink>
                      </SidebarMenuItem>
                      <SidebarMenuItem>
                        <SidebarNavLink
                          href={hrefFromParsedRoute(
                            { kind: "samples" },
                            projectId
                          )}
                          className="flex items-center gap-2"
                        >
                          <span>Samples</span>
                          {missingSampleCount > 0 && (
                            <span
                              role="img"
                              aria-label={`${missingSampleCount} missing samples`}
                              className="ml-auto size-1.5 shrink-0 rounded-full bg-warn"
                            />
                          )}
                        </SidebarNavLink>
                      </SidebarMenuItem>
                      <SidebarMenuItem>
                        <SidebarNavLink
                          href={hrefFromParsedRoute(
                            { kind: "repos" },
                            projectId
                          )}
                        >
                          Repositories
                        </SidebarNavLink>
                      </SidebarMenuItem>
                    </SidebarMenu>
                  ),
                },
              }
            : {}),
          notebook: notebookSection(allNotes),
        }}
      />
    </nav>
  );
}

function notebookSection(notes: NoteSummary[]): SidebarSectionContent {
  const items = notes.map((note) => ({
    id: note.id,
    label: noteTitle(note.title),
    href: noteHref(note.id),
    updatedAt: note.updatedAt,
    badge: note.track?.title ?? null,
  }));

  return {
    label: "Notebook",
    separator: true,
    hint: "Personal",
    hrefNew: NEW_NOTE_HREF,
    newLabel: "New note",
    hrefAll: NOTES_HREF,
    children: (
      <SidebarRecentNotes
        notes={items}
        hrefAll={NOTES_HREF}
        allLabel="Show all notes"
      />
    ),
  };
}
