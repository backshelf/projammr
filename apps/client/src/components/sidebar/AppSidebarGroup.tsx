"use client";

import { ReadErrorState } from "@/components/feedback/ReadErrorState";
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
import { onInvalidated } from "@/lib/mutation";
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
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";

type LoadedSidebarData =
  | {
      kind: "workspace";
      projectId: null;
      notes: NoteSummary[] | ActionError;
    }
  | {
      kind: "project";
      projectId: number;
      projectImage: string | null;
      canEdit: boolean;
      collections: CollectionSummary[] | ActionError;
      tracks: TrackSummary[] | ActionError;
      notes: NoteSummary[] | ActionError;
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

function isUnauthorized(value: unknown): boolean {
  return isActionError(value) && value.status === 401;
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
 *
 * `renderId` is new each time the server renders the shell, which is what every
 * route refresh does (`router.refresh()`, a `written()` action), so the lists
 * reload after a write and stay put across plain navigations.
 */
export function AppSidebarGroup({
  currentProjectId = null,
  renderId,
}: {
  currentProjectId?: number | null;
  renderId: string;
}) {
  const hydrated = useHydrated();
  const isMobile = useIsMobile();
  const isDesktop = hydrated && !isMobile;

  const current = useCurrentRoute();
  const pathname = usePathname();
  const router = useRouter();

  const activeProjectId =
    current?.projectId ??
    settingsProjectId(pathname) ??
    currentProjectId ??
    null;

  const [state, setState] = useState<LoadedSidebarData | null>(null);
  const [reloadCount, setReloadCount] = useState(0);

  const handleRetry = useCallback(() => {
    setReloadCount((count) => count + 1);
  }, []);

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
        if (isUnauthorized(allNotes)) {
          router.replace("/auth/recover");
          return;
        }
        setState({
          kind: "workspace",
          projectId: null,
          notes: allNotes,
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

      if (
        isUnauthorized(project) ||
        isUnauthorized(collections) ||
        isUnauthorized(allTracks) ||
        isUnauthorized(allNotes)
      ) {
        router.replace("/auth/recover");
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
        tracks: allTracks,
        notes: allNotes,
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
  }, [isDesktop, activeProjectId, renderId, reloadCount, router]);

  // The note editor saves without a route refresh, which would take the caret.
  useEffect(() => {
    if (!isDesktop) return;
    return onInvalidated("notes", () => {
      void safeGet<NoteSummary[]>(
        browserApi.GET("/api/notes"),
        "Failed to load notes"
      ).then((notes) => {
        if (isActionError(notes)) return;
        setState((shown) => shown && { ...shown, notes });
      });
    });
  }, [isDesktop]);

  if (!isDesktop || !state || state.projectId !== activeProjectId) {
    return <SidebarGroupsSkeleton hasProject={activeProjectId !== null} />;
  }

  if (state.kind === "workspace") {
    return (
      <nav aria-label="Workspace" className="flex flex-col gap-3.5 pt-2.5 pb-4">
        <SidebarSections
          sections={{
            notebook: notebookSection(state.notes, handleRetry),
          }}
        />
      </nav>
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
            children: isActionError(collections) ? (
              <ReadErrorState
                variant="compact"
                title="Couldn't load collections"
                detail="Tracks and studio tools remain available."
                onRetry={handleRetry}
                className="flex-col items-start"
              />
            ) : (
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
            children: isActionError(allTracks) ? (
              <ReadErrorState
                variant="compact"
                title="Couldn't load tracks"
                detail="Other sections remain available."
                onRetry={handleRetry}
                className="flex-col items-start"
              />
            ) : (
              <SidebarRecentTracks
                tracks={allTracks.map((track) => ({
                  id: track.id,
                  label: track.title,
                  href: hrefFromParsedRoute(
                    { kind: "track", trackId: track.id },
                    projectId
                  ),
                  swatch: distinctArtwork(track.artwork, projectImage),
                  archivedAt: track.archivedAt,
                }))}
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
          notebook: notebookSection(allNotes, handleRetry),
        }}
      />
    </nav>
  );
}

function notebookSection(
  notes: NoteSummary[] | ActionError,
  onRetry: () => void
): SidebarSectionContent {
  return {
    label: "Notebook",
    separator: true,
    hint: "Personal",
    hrefNew: NEW_NOTE_HREF,
    newLabel: "New note",
    hrefAll: NOTES_HREF,
    children: isActionError(notes) ? (
      <ReadErrorState
        variant="compact"
        title="Couldn't load notes"
        detail="Your saved notes are safe."
        onRetry={onRetry}
        className="flex-col items-start"
      />
    ) : (
      <SidebarRecentNotes
        notes={notes.map((note) => ({
          id: note.id,
          label: noteTitle(note.title),
          href: noteHref(note.id),
          updatedAt: note.updatedAt,
          badge: note.track?.title ?? null,
        }))}
        hrefAll={NOTES_HREF}
        allLabel="Show all notes"
      />
    ),
  };
}
