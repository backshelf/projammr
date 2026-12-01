import { TopStrip, TopStripFallback } from "@/components/dock/TopStrip";
import { signInUrlFor } from "@/lib/next-path";
import { roleSatisfies } from "@/lib/roles";
import { cachedMyProjects, currentProjectIdCookie } from "@/lib/server-data";
import { getCachedSession, isSignedOut } from "@/lib/session";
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

type SearchParams = Promise<{
  title?: string;
  text?: string;
  url?: string;
}>;

/**
 * Web Share Target landing route. `public/sw.js` intercepts `POST /share-target`,
 * stashes the multipart files/metadata in Cache API, and redirects `303` here.
 */
export default async function ShareTargetPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const session = await getCachedSession();
  if (isSignedOut(session)) {
    redirect(signInUrlFor("/share-target?shared=1"));
  }

  const [projects, cookieProjectId, query] = await Promise.all([
    cachedMyProjects(),
    currentProjectIdCookie(),
    searchParams,
  ]);

  const editableProjects = projects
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
            title="Shared to Projammr"
            lede="Choose where to place what you shared."
          />
          <ShareTargetClient
            projects={editableProjects}
            defaultProjectId={defaultProjectId}
            initialTitle={query.title}
            initialText={query.text}
            initialUrl={query.url}
          />
        </ScrollRoot>
      </div>
    </div>
  );
}
