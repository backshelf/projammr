"use client";

import type { TabContext } from "@/components/dock/tabs";
import { useCurrentProjectId } from "@/components/layout/CurrentProjectProvider";
import { useCurrentRoute } from "@/hooks/use-current-route";
import { isSettingsPath } from "@/lib/settings/href";
import { isNotesPath, PROJECTS_HREF } from "@/lib/utils";
import { usePathname } from "next/navigation";
import { useMemo } from "react";

/**
 * The phone chrome's view of the current URL: the project in scope (the
 * route's own, else the shell's), the parsed route within a project, and the
 * raw pathname the Notes tab matches directly. `null` outside `/project/:id`, `/projects`, `/notes` and
 * `/settings`, where the dock has nothing to show — `/profile`, `/`,
 * `/invite/*`, `/project/new`.
 */
export function useTabContext(): TabContext | null {
  const pathname = usePathname();
  const current = useCurrentRoute();
  const shellProjectId = useCurrentProjectId();

  return useMemo(() => {
    if (current) {
      return { projectId: current.projectId, route: current.route, pathname };
    }

    if (pathname === PROJECTS_HREF) {
      return { projectId: shellProjectId, route: null, pathname };
    }

    if (isNotesPath(pathname)) {
      return { projectId: shellProjectId, route: null, pathname };
    }

    if (isSettingsPath(pathname)) {
      return {
        projectId: shellProjectId,
        route: null,
        pathname,
      };
    }

    return null;
  }, [current, pathname, shellProjectId]);
}
