"use client";

import { CenteredPageShell } from "@/components/auth/CenteredPageShell";
import { AppLink } from "@/components/navigation/AppLink";
import { type CurrentRoute, useCurrentRoute } from "@/hooks/use-current-route";
import { useProjectRole } from "@/hooks/use-project-role";
import { browserApi } from "@/lib/browser-api";
import { errorCopy, notFoundCopy, type RouteCopy } from "@/lib/route-copy";
import type { ParsedRoute } from "@/lib/route-parser";
import { hrefFromParsedRoute, PROJECTS_HREF } from "@/lib/utils";
import { Button } from "@workspace/ui/components/button";
import { useEffect, useState } from "react";

/** The address `copy`'s link goes to: a route under the current project, or "/" with no project to scope it to. */
const linkHref = (current: CurrentRoute | null, copy: RouteCopy): string =>
  current ? hrefFromParsedRoute(copy.link.route, current.projectId) : "/";

/** The route the current URL names, or the page fallback with no project to read one from. */
const NO_PROJECT_ROUTE: ParsedRoute = { kind: "not-found" };

/**
 * Whether the project the shell was rendered for has since closed to the
 * reader, which answers every page in it as not found.
 */
function useLostAccess(projectId: number | null): boolean {
  const [lost, setLost] = useState(false);
  useEffect(() => {
    if (projectId === null) return;
    let cancelled = false;
    browserApi
      .GET("/api/projects/{id}", {
        params: { path: { id: String(projectId) } },
      })
      .then(({ response }) => {
        if (!cancelled) setLost([403, 404].includes(response.status));
      })
      // Unreachable is not refused: the page's own copy stands.
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [projectId]);
  return lost;
}

/**
 * The project shell's `not-found.tsx`: keeps `TopStrip` and the project role
 * provider mounted while a module page's `notFound()` replaces only the page
 * area below them.
 */
export function RouteNotFound() {
  const current = useCurrentRoute();
  const project = useProjectRole();
  const lostAccess = useLostAccess(project?.id ?? null);
  const copy = notFoundCopy(current?.route ?? NO_PROJECT_ROUTE);

  if (project && lostAccess) {
    return (
      <CenteredPageShell
        inShell
        title={`You no longer have access to ${project.name}`}
        body="You were removed from it, or it was deleted. Ask its owner if this is a mistake."
      >
        <Button asChild>
          {/* A full load: the shell still lists the project. */}
          <a href={PROJECTS_HREF}>All projects</a>
        </Button>
      </CenteredPageShell>
    );
  }

  return (
    <CenteredPageShell inShell title={copy.title} body={copy.body}>
      <Button asChild>
        <AppLink href={linkHref(current, copy)}>{copy.link.label}</AppLink>
      </Button>
    </CenteredPageShell>
  );
}

/**
 * What `(app)/not-found.tsx` says. A project that will not open at all ends up
 * there, above its own shell, with nothing left to name it by.
 */
export function NotFoundBody() {
  return useCurrentRoute()
    ? "This project doesn't exist, or you're not in it. If you used to be, ask its owner to invite you again."
    : "This page doesn't exist, or you don't have access to it.";
}

/**
 * The project shell's `error.tsx`: keeps `TopStrip` and the project role
 * provider mounted while a module page's thrown error replaces only the page
 * area below them.
 */
export function RouteError({ retry }: { retry: () => void }) {
  const current = useCurrentRoute();
  const copy = errorCopy(current?.route ?? NO_PROJECT_ROUTE);

  return (
    <CenteredPageShell inShell title={copy.title} body={copy.body}>
      <div className="flex items-center gap-2">
        <Button onClick={() => retry()}>Try again</Button>
        <Button variant="ghost" asChild>
          <AppLink href={linkHref(current, copy)}>{copy.link.label}</AppLink>
        </Button>
      </div>
    </CenteredPageShell>
  );
}
