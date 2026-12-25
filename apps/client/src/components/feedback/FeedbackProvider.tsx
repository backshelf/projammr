"use client";

import { postRead } from "@/components/comments/reads";
import { useCurrentProjectId } from "@/components/layout/CurrentProjectProvider";
import { useAfterHydration } from "@/hooks/use-after-hydration";
import { browserApi } from "@/lib/browser-api";
import { onInvalidated } from "@/lib/mutation";
import type { FeedbackSummary } from "@workspace/api/api";
import type { EntityKind } from "@workspace/api/lib/enums";
import { usePathname } from "next/navigation";
import {
  createContext,
  use,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { toast } from "sonner";

type Feedback = {
  /** Null until it is read, and where the shell is on no project. */
  summary: FeedbackSummary | null;
  /** How many comments on a thing, a track's versions included, are unread. */
  unreadOn: (type: EntityKind, id: number) => number;
  /** Marks as read everything unread when the counts were last read. */
  markAllRead: () => Promise<void>;
};

/** How soon a comment somebody else writes shows up on a page left open. */
const EVERY_MS = 60_000;

const NONE: Feedback = {
  summary: null,
  unreadOn: () => 0,
  markAllRead: async () => {},
};

const FeedbackContext = createContext<Feedback>(NONE);

/** What feedback in the shell's project waits on the viewer. Nothing outside the signed-in shell. */
export const useFeedback = (): Feedback =>
  useAfterHydration(use(FeedbackContext), NONE);

/**
 * The viewer's unread and open comment counts in the shell's project, held once
 * for the sidebar, the tables and the project home. They are read again when
 * the server renders the shell again (`renderId`, new on every route refresh),
 * on every page and every minute while the window is in view, and when comments
 * are marked read.
 */
export function FeedbackProvider({
  renderId,
  children,
}: {
  renderId: string;
  children: ReactNode;
}) {
  const projectId = useCurrentProjectId();
  const pathname = usePathname();
  const [state, setState] = useState<{
    projectId: number;
    summary: FeedbackSummary;
  } | null>(null);
  const [readCount, setReadCount] = useState(0);

  useEffect(() => {
    if (projectId === null) return;
    const controller = new AbortController();
    browserApi
      .GET("/api/projects/{id}/feedback/summary", {
        params: { path: { id: String(projectId) } },
        signal: controller.signal,
      })
      .then(({ data }) => {
        if (data && !controller.signal.aborted) {
          setState({ projectId, summary: data });
        }
      })
      .catch(() => {
        // The counts stay as they were; the next read puts them right.
      });
    return () => controller.abort();
  }, [projectId, renderId, pathname, readCount]);

  useEffect(() => {
    const again = () => setReadCount((count) => count + 1);
    const onVisible = () => {
      if (document.visibilityState === "visible") again();
    };
    document.addEventListener("visibilitychange", onVisible);
    const timer = setInterval(onVisible, EVERY_MS);
    const off = onInvalidated("feedback", again);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      off();
    };
  }, []);

  const summary = state?.projectId === projectId ? state.summary : null;

  const markAllRead = useCallback(async () => {
    if (projectId === null || summary?.newestUnreadId == null) return;
    if (!(await postRead(projectId, { through: summary.newestUnreadId }))) {
      toast.error("Could not mark the comments as read");
    }
  }, [projectId, summary]);

  const value = useMemo<Feedback>(
    () => ({
      summary,
      unreadOn: (type, id) =>
        summary?.unreadOn.find((on) => on.type === type && on.id === id)
          ?.unread ?? 0,
      markAllRead,
    }),
    [summary, markAllRead]
  );

  return <FeedbackContext value={value}>{children}</FeedbackContext>;
}
