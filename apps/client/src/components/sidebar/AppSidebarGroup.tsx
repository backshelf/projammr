"use client";

import { ReadErrorState } from "@/components/feedback/ReadErrorState";
import { usePins } from "@/components/pins/PinsProvider";
import { pinnedItems } from "@/components/sidebar/sidebar-lists";
import { useSidebarData } from "@/components/sidebar/SidebarDataProvider";
import { SidebarNavLink } from "@/components/sidebar/SidebarNavLink";
import {
  SidebarCollections,
  SidebarPinned,
  SidebarRecentNotes,
  SidebarRecentTracks,
} from "@/components/sidebar/SidebarRecents";
import {
  SidebarSections,
  type SidebarSectionContent,
} from "@/components/sidebar/SidebarSections";
import { withoutArchived } from "@/lib/archived";
import { useShellPolicy } from "@/lib/policies/provider";
import { samplesPageHref } from "@/lib/samples-graph";
import {
  hrefFromParsedRoute,
  NEW_NOTE_HREF,
  noteHref,
  NOTES_HREF,
  noteTitle,
} from "@/lib/utils";
import type { NoteSummary } from "@workspace/api/api";
import {
  isActionError,
  type ActionError,
} from "@workspace/api/lib/action-result";
import { pluralizeCount } from "@workspace/session-diff/format";
import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarMenu,
  SidebarMenuItem,
  SidebarMenuSkeleton,
} from "@workspace/ui/components/sidebar";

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

/** The desktop sidebar's sections for the shell's project, or the personal
 *  notebook alone when none is selected. */
export function AppSidebarGroup() {
  const {
    projectId: activeProjectId,
    loaded: state,
    retry: handleRetry,
  } = useSidebarData();
  const pins = usePins();
  const samplesDefaults = useShellPolicy().inventoryDefaults.samples;

  if (!state) {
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
    hasSets,
  } = state;
  const pinned = pinnedItems(
    pins?.pins ?? [],
    isActionError(allTracks) ? [] : withoutArchived(allTracks),
    isActionError(collections) ? [] : withoutArchived(collections)
  );

  return (
    <nav aria-label="Project" className="flex flex-col gap-3.5 pt-2.5 pb-4">
      <SidebarSections
        sections={{
          ...(pinned.length > 0
            ? {
                pinned: {
                  label: "Pinned",
                  hint: "Yours",
                  children: (
                    <SidebarPinned
                      pinned={pinned}
                      projectId={projectId}
                      projectImage={projectImage}
                    />
                  ),
                },
              }
            : {}),
          collections: {
            label: "Collections",
            ...(canEdit
              ? {
                  hrefNew: hrefFromParsedRoute(
                    { kind: "collection-new" },
                    projectId
                  ),
                  newLabel: "New collection",
                  newCommand: "new-collection",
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
                collections={withoutArchived(collections)}
                projectId={projectId}
                projectImage={projectImage}
              />
            ),
          },
          tracks: {
            label: "Recent tracks",
            ...(canEdit
              ? {
                  hrefNew: hrefFromParsedRoute(
                    { kind: "track-new" },
                    projectId
                  ),
                  newLabel: "New track",
                  newCommand: "new-track",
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
                tracks={allTracks}
                projectId={projectId}
                projectImage={projectImage}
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
                  startsCollapsed: !hasSets,
                  whenCollapsed: (unassignedCount > 0 ||
                    missingSampleCount > 0) && (
                    <span className="ml-auto flex min-w-0 items-center gap-1.5 pr-1.5 text-micro text-ink-faint tabular-nums">
                      {unassignedCount > 0 && (
                        <span className="truncate">
                          {unassignedCount} unassigned
                        </span>
                      )}
                      {missingSampleCount > 0 && (
                        <span
                          role="img"
                          aria-label={`${pluralizeCount(missingSampleCount, "sample")} missing`}
                          title={`${pluralizeCount(missingSampleCount, "sample")} missing`}
                          className="size-1.5 shrink-0 rounded-full bg-warn"
                        />
                      )}
                    </span>
                  ),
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
                          href={samplesPageHref(
                            projectId,
                            // The count takes in library samples, so the page
                            // it opens has to show them.
                            missingSampleCount > 0
                              ? { show: "missing", library: true }
                              : {},
                            samplesDefaults
                          )}
                          className="flex items-center gap-2"
                        >
                          <span>Samples</span>
                          {missingSampleCount > 0 && (
                            <span className="ml-auto shrink-0 text-micro text-warn tabular-nums">
                              {missingSampleCount} missing
                            </span>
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
                      <SidebarMenuItem>
                        <SidebarNavLink
                          href={hrefFromParsedRoute(
                            { kind: "trash" },
                            projectId
                          )}
                        >
                          Trash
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
    newCommand: "new-note",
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
