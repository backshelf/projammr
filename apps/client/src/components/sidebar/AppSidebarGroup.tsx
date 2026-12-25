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
import { distinctArtwork } from "@/lib/art";
import { redirectIfUnauthorized } from "@/lib/loaded";
import { roleSatisfies } from "@/lib/roles";
import {
  cachedCollectionSummaries,
  cachedMyNotes,
  cachedProjectCounts,
  cachedTrackSummaries,
} from "@/lib/server-data";
import {
  hrefFromParsedRoute,
  NEW_NOTE_HREF,
  noteHref,
  NOTES_HREF,
  noteTitle,
} from "@/lib/utils";
import type { MyProject, NoteSummary } from "@workspace/api/api";
import {
  isActionError,
  type ActionError,
} from "@workspace/api/lib/action-result";
import { SidebarMenu, SidebarMenuItem } from "@workspace/ui/components/sidebar";

/**
 * The sidebar's sections for the current project. Every list goes down whole:
 * how many recents show, whether archived ones count and how the collections
 * are ordered follow the shell policy on the client.
 */
export async function AppSidebarGroup({ project }: { project?: MyProject }) {
  if (!project) {
    const allNotes = await cachedMyNotes();
    if (isActionError(allNotes)) redirectIfUnauthorized(allNotes);
    return (
      <nav aria-label="Workspace" className="flex flex-col gap-3.5 pt-2.5 pb-4">
        <SidebarSections
          sections={{
            notebook: notebookSection(allNotes),
          }}
        />
      </nav>
    );
  }

  const canEdit = roleSatisfies(project.role, "editor");
  const [collections, allTracks, allNotes, counts] = await Promise.all([
    cachedCollectionSummaries(project.id),
    cachedTrackSummaries(project.id),
    cachedMyNotes(),
    canEdit ? cachedProjectCounts(project.id) : Promise.resolve(null),
  ]);

  if (isActionError(collections)) redirectIfUnauthorized(collections);
  if (isActionError(allTracks)) redirectIfUnauthorized(allTracks);
  if (isActionError(allNotes)) redirectIfUnauthorized(allNotes);

  const unassignedCount =
    counts && !isActionError(counts) ? counts.unassignedSets : 0;
  const missingSampleCount =
    counts && !isActionError(counts) ? counts.missingSamples : 0;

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
                    project.id
                  ),
                  newLabel: "New collection",
                }
              : {}),
            hrefAll: hrefFromParsedRoute(
              { kind: "collection-all" },
              project.id
            ),
            children: isActionError(collections) ? (
              <ReadErrorState
                variant="compact"
                title="Couldn't load collections"
                detail="Tracks and studio tools remain available."
                className="flex-col items-start"
              />
            ) : (
              <SidebarCollections
                collections={collections}
                projectId={project.id}
                projectImage={project.image}
              />
            ),
          },
          tracks: {
            label: "Tracks",
            ...(canEdit
              ? {
                  hrefNew: hrefFromParsedRoute(
                    { kind: "track-new" },
                    project.id
                  ),
                  newLabel: "New track",
                }
              : {}),
            hrefAll: hrefFromParsedRoute({ kind: "track-all" }, project.id),
            children: isActionError(allTracks) ? (
              <ReadErrorState
                variant="compact"
                title="Couldn't load tracks"
                detail="Other sections remain available."
                className="flex-col items-start"
              />
            ) : (
              <SidebarRecentTracks
                tracks={allTracks.map((track) => ({
                  id: track.id,
                  label: track.title,
                  href: hrefFromParsedRoute(
                    { kind: "track", trackId: track.id },
                    project.id
                  ),
                  swatch: distinctArtwork(track.artwork, project.image),
                  archivedAt: track.archivedAt,
                }))}
                hrefAll={hrefFromParsedRoute({ kind: "track-all" }, project.id)}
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
                            project.id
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
                            project.id
                          )}
                        >
                          Plugins
                        </SidebarNavLink>
                      </SidebarMenuItem>
                      <SidebarMenuItem>
                        <SidebarNavLink
                          href={hrefFromParsedRoute(
                            { kind: "samples" },
                            project.id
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
                            project.id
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

function notebookSection(
  notes: NoteSummary[] | ActionError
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
