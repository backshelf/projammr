"use client";

import { clientRecordVisit } from "@/lib/client-api";
import { useEffect } from "react";

/** How long the page has to be in front of someone to count as read. */
const READ_MS = 5_000;

/**
 * Notes that the viewer has had this read of the project home in front of them,
 * which is what the next visit's NEW counts from. Only a page that is on screen
 * for a few seconds counts: a prefetch never mounts this, and a tab opened in
 * the background waits until it is looked at. Nothing shown changes, here or in
 * another tab: a visit lasts until hours have gone by (`VISIT_GAP_MS` on the
 * server). An empty project's home passes the time it was created, which leaves
 * everything that lands in it still new. A failed call is let go, since the next look sends a newer one.
 */
export function RecordVisit({
  projectId,
  readAt,
}: {
  projectId: number;
  readAt: string;
}) {
  useEffect(() => {
    let timer: number | undefined;
    const stop = () => window.clearTimeout(timer);
    const watch = () => {
      stop();
      if (document.visibilityState !== "visible") return;
      timer = window.setTimeout(() => {
        document.removeEventListener("visibilitychange", watch);
        void clientRecordVisit(projectId, readAt);
      }, READ_MS);
    };
    watch();
    document.addEventListener("visibilitychange", watch);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", watch);
    };
  }, [projectId, readAt]);

  return null;
}
