"use client";

import { NOTES_HREF } from "@/lib/utils";
import type { NoteSummary } from "@workspace/api/api";
import { ScrollRoot } from "@workspace/ui/components/layout/scroll-root";
import { cn } from "@workspace/ui/lib/utils";
import { usePathname } from "next/navigation";
import {
  createContext,
  useCallback,
  use,
  useMemo,
  useState,
  type ReactNode,
} from "react";

type Notebook = {
  summaries: NoteSummary[];
  loadError: string | null;
  /** The project last worked in, from the `currentProject` cookie. */
  currentProjectId: number | null;
  upsert: (summary: NoteSummary) => void;
  remove: (id: number) => void;
};

/**
 * Null outside the notebook: `NoteEditor` also mounts on a track page, where
 * there is no list to keep in step.
 */
const NotebookContext = createContext<Notebook | null>(null);

export const useNotebook = () => use(NotebookContext);

/**
 * The notebook's two panes: the list of notes and the open note's editor. Side
 * by side from `md:` up; below it only one is on screen, chosen by whether a
 * note (or the new-note route) is open.
 */
export function NotebookShell({
  summaries,
  loadError = null,
  currentProjectId = null,
  topStrip,
  list,
  children,
}: {
  summaries: NoteSummary[];
  loadError?: string | null;
  currentProjectId?: number | null;
  topStrip?: ReactNode;
  list: ReactNode;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const editorOpen = pathname !== NOTES_HREF;
  const notebook = useNotebookState(summaries, loadError, currentProjectId);

  return (
    <NotebookContext value={notebook}>
      <div className={"flex h-full min-h-0 flex-col"}>
        {topStrip && (
          <div className={cn("shrink-0 md:hidden", editorOpen && "hidden")}>
            {topStrip}
          </div>
        )}
        <div
          className={
            "grid min-h-0 flex-1 grid-cols-1 md:grid-cols-[20rem_minmax(0,1fr)]"
          }
        >
          <ScrollRoot
            pane="notes"
            routeKey={pathname}
            className={cn(
              "scroll-pb-[calc(var(--dock,0px)+var(--keyboard,0px))] border-rule bg-paper-sunk md:block md:border-r",
              editorOpen && "hidden"
            )}
          >
            {list}
          </ScrollRoot>
          <ScrollRoot
            pane="note"
            routeKey={pathname}
            className={cn(
              "scroll-pb-[calc(var(--dock,0px)+var(--keyboard,0px)+var(--accessory-bar,0px))] md:block",
              !editorOpen && "hidden"
            )}
          >
            {children}
          </ScrollRoot>
        </div>
      </div>
    </NotebookContext>
  );
}

/**
 * The list the editor writes back into. It starts as the server's list and is
 * replaced whenever a new one arrives — adjusted during render rather than in
 * an effect, so a route refresh never paints the previous request's notes.
 */
function useNotebookState(
  seed: NoteSummary[],
  loadError: string | null,
  currentProjectId: number | null
): Notebook {
  const [seen, setSeen] = useState(seed);
  const [summaries, setSummaries] = useState(seed);

  if (seen !== seed) {
    setSeen(seed);
    setSummaries(seed);
  }

  const upsert = useCallback((summary: NoteSummary) => {
    setSummaries((current) =>
      [summary, ...current.filter((note) => note.id !== summary.id)].sort(
        byListOrder
      )
    );
  }, []);

  const remove = useCallback((id: number) => {
    setSummaries((current) => current.filter((note) => note.id !== id));
  }, []);

  return useMemo(
    () => ({ summaries, loadError, currentProjectId, upsert, remove }),
    [summaries, loadError, currentProjectId, upsert, remove]
  );
}

/** The server's order for the list: pinned first, then most recently edited. */
const byListOrder = (a: NoteSummary, b: NoteSummary): number =>
  Number(b.pinned) - Number(a.pinned) ||
  Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
