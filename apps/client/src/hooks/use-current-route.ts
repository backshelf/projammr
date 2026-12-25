"use client";

import { parseId } from "@/lib/route-pattern";
import { parseRoute, type ParsedRoute } from "@/lib/route-parser";
import { useParams } from "next/navigation";
import { useMemo } from "react";

export type CurrentRoute = { projectId: number; route: ParsedRoute };

/**
 * The project the URL is scoped to and the route within it, or `null`
 * everywhere outside `/project/:id` — `/`, `/settings`, `/invite/*` and
 * `/project/new`, none of which belong to a project.
 */
export function useCurrentRoute(): CurrentRoute | null {
  // Null outside any route, which the types leave out: the root not-found page.
  const params: { projectId?: string; route?: string[] } | null = useParams();

  return useMemo(() => {
    const projectId = parseId(params?.projectId);
    if (projectId === null) return null;

    return { projectId, route: parseRoute(params?.route ?? []) };
  }, [params]);
}
