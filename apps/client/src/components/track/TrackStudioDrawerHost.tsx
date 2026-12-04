"use client";

import { useEntityKey } from "@/components/commands/entity-surface";
import { useParamWriter } from "@/hooks/use-param-writer";
import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import { type ComponentProps, useCallback } from "react";
import type { TrackStudioDrawer } from "./TrackStudioDrawer";

const LazyTrackStudioDrawer = dynamic(
  () => import("./TrackStudioDrawer").then((mod) => mod.TrackStudioDrawer),
  { ssr: false }
);

/**
 * Splits the heavy Studio drawer (session diff/branch graph/samples/dialogs)
 * out of the monolithic `[...route]` entry chunk so track and sibling routes
 * do not parse it synchronously on first paint, while registering the Track
 * Studio toggle hotkey immediately on mount.
 */
export function TrackStudioDrawerHost(
  props: ComponentProps<typeof TrackStudioDrawer>
) {
  const searchParams = useSearchParams();
  const { write } = useParamWriter({ shallow: true });

  const open = Boolean(searchParams.get("studio"));
  const requestedSessionId = Number(searchParams.get("session"));
  const activeSessionId =
    Number.isInteger(requestedSessionId) && requestedSessionId > 0
      ? requestedSessionId
      : (props.studio.mainSession?.id ?? null);

  const toggleStudio = useCallback(() => {
    if (open) {
      write({
        studio: null,
        session: null,
        branch: null,
        from: null,
        to: null,
        checkpoints: null,
      });
    } else {
      write({
        studio: "overview",
        session: activeSessionId != null ? String(activeSessionId) : null,
      });
    }
  }, [open, write, activeSessionId]);

  useEntityKey("studio", toggleStudio);

  return <LazyTrackStudioDrawer {...props} />;
}
