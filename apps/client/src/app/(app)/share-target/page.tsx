import { TopStrip, TopStripFallback } from "@/components/dock/TopStrip";
import { cachedBrand } from "@/lib/brand";
import { redirectIfUnauthorized } from "@/lib/loaded";
import { signInUrlFor } from "@/lib/next-path";
import { roleSatisfies } from "@/lib/roles";
import { withoutArchived } from "@/lib/archived";
import { cachedMyProjects, currentProjectIdCookie } from "@/lib/server-data";
import { getCachedSession, isSignedOut } from "@/lib/session";
import { searchParam, type RouteSearchParams } from "@/modules/route-module";
import { isActionError } from "@workspace/api/lib/action-result";
import { PageHead } from "@workspace/ui/components/layout/page-head";
import { ScrollRoot } from "@workspace/ui/components/layout/scroll-root";
import { PAGE } from "@workspace/ui/lib/shell";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { ShareTargetClient } from "./ShareTargetClient";

export const metadata: Metadata = {
  title: "Shared",
};

/**
 * Web Share Target landing route. `public/sw.js` intercepts `POST /share-target`,
 * stashes the multipart files/metadata in Cache API, and redirects `303` here.
 */
export default async function ShareTargetPage({
  searchParams,
}: {
  searchParams: Promise<RouteSearchParams>;
}) {
  const session = await getCachedSession();
  if (isSignedOut(session)) {
    redirect(signInUrlFor("/share-target?shared=1"));
  }

  const [projectsResult, cookieProjectId, query, brand] = await Promise.all([
    cachedMyProjects(),
    currentProjectIdCookie(),
    searchParams,
    cachedBrand(),
  ]);
  if (isActionError(projectsResult)) {
    redirectIfUnauthorized(projectsResult);
  }
  const projects = isActionError(projectsResult) ? [] : projectsResult;

  const editableProjects = withoutArchived(projects)
    .filter((project) => roleSatisfies(project.role, "editor"))
    .map((project) => ({ id: project.id, name: project.name }));

  const defaultProjectId =
    editableProjects.find((p) => p.id === cookieProjectId)?.id ??
    editableProjects[0]?.id ??
    null;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <Suspense fallback={<TopStripFallback />}>
        <TopStrip back />
      </Suspense>
      <div className="min-h-0 flex-1">
        <ScrollRoot className={PAGE}>
          <PageHead
            title={`Shared to ${brand.name}`}
            lede="Choose where to place what you shared."
          />
          <ShareTargetClient
            projects={editableProjects}
            defaultProjectId={defaultProjectId}
            initialTitle={searchParam(query.title)}
            initialText={searchParam(query.text)}
            initialUrl={searchParam(query.url)}
          />
        </ScrollRoot>
      </div>
    </div>
  );
}
