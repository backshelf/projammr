"use client";

import { useCurrentProjectId } from "@/components/layout/CurrentProjectProvider";
import { useAfterHydration } from "@/hooks/use-after-hydration";
import { browserApi } from "@/lib/browser-api";
import { onInvalidated } from "@/lib/mutation";
import { roleSatisfies } from "@/lib/roles";
import type {
  CollectionSummary,
  NoteSummary,
  Project,
  ProjectCounts,
  Status,
  TrackSummary,
} from "@workspace/api/api";
import {
  isActionError,
  toActionResult,
  type ActionError,
} from "@workspace/api/lib/action-result";
import { useHydrated } from "@workspace/ui/hooks/use-hydrated";
import { useIsMobile } from "@workspace/ui/hooks/use-mobile";
import { useRouter } from "next/navigation";
import {
  createContext,
  use,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

type LoadedSidebarData =
  | {
      kind: "workspace";
      /** Null with no project; a number for one that is gone or closed to the reader. */
      projectId: number | null;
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
      /** Empty when they could not be read: only the row menus' "Set status" needs them. */
      statuses: Status[];
      unassignedCount: number;
      missingSampleCount: number;
      hasSets: boolean;
    };

function failedWith(value: unknown, status: number): boolean {
  return isActionError(value) && value.status === status;
}

const isUnauthorized = (value: unknown) => failedWith(value, 401);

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

type SidebarData = {
  /** The project the sidebar shows, `null` for the personal notebook alone. */
  projectId: number | null;
  /** What was read for `projectId`, or `null` until it lands. */
  loaded: LoadedSidebarData | null;
  retry: () => void;
};

const SidebarDataContext = createContext<SidebarData>({
  projectId: null,
  loaded: null,
  retry: () => {},
});

export function useSidebarData(): SidebarData {
  const data = use(SidebarDataContext);
  return { ...data, loaded: useAfterHydration(data.loaded, null) };
}

/**
 * Reads what the desktop sidebar shows for the shell's project (or the personal
 * notebook when no project is selected). Fetching is gated behind the desktop
 * viewport check (`width >= 768px`) so phones never stream or request sidebar
 * lists.
 *
 * `renderId` is new each time the server renders the shell, which is what every
 * route refresh does (`router.refresh()`, a `written()` action), so the lists
 * reload after a write and stay put across plain navigations.
 */
export function SidebarDataProvider({
  renderId,
  children,
}: {
  renderId: string;
  children: ReactNode;
}) {
  const hydrated = useHydrated();
  const isMobile = useIsMobile();
  const isDesktop = hydrated && !isMobile;

  const router = useRouter();

  const activeProjectId = useCurrentProjectId();

  const [state, setState] = useState<LoadedSidebarData | null>(null);
  const [reloadCount, setReloadCount] = useState(0);

  const retry = useCallback(() => {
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
      const statusesPromise = safeGet<Status[]>(
        browserApi.GET("/api/projects/{id}/statuses", {
          params: { path },
          signal,
        }),
        "Failed to load statuses"
      );
      const countsPromise = projectPromise.then((proj) =>
        !isActionError(proj) && roleSatisfies(proj.role, "editor")
          ? safeGet<ProjectCounts>(
              browserApi.GET("/api/projects/{id}/counts", {
                params: { path },
                signal,
              }),
              "Failed to load project counts"
            )
          : null
      );

      const [project, collections, allTracks, allNotes, statuses, counts] =
        await Promise.all([
          projectPromise,
          collectionsPromise,
          tracksPromise,
          notesPromise,
          statusesPromise,
          countsPromise,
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

      // The page says the project is not found; its lists would only say they
      // failed, and trying again cannot help.
      if (failedWith(project, 404)) {
        setState({
          kind: "workspace",
          projectId: activeProjectId,
          notes: allNotes,
        });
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
        statuses: isActionError(statuses) ? [] : statuses,
        unassignedCount:
          counts && !isActionError(counts) ? counts.unassignedSets : 0,
        missingSampleCount:
          counts && !isActionError(counts) ? counts.missingSamples : 0,
        hasSets: counts != null && !isActionError(counts) && counts.hasSets,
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

  const loaded =
    isDesktop && state?.projectId === activeProjectId ? state : null;
  const value = useMemo(
    () => ({ projectId: activeProjectId, loaded, retry }),
    [activeProjectId, loaded, retry]
  );

  return <SidebarDataContext value={value}>{children}</SidebarDataContext>;
}
