import { cn } from "@workspace/ui/lib/utils";
import { TopStrip, TopStripFallback } from "@/components/dock/TopStrip";
import { ReadErrorState } from "@/components/feedback/ReadErrorState";
import { HomeProjectList } from "@/components/home/HomeProjectList";
import { AppLink } from "@/components/navigation/AppLink";
import { DIT_SETUP_HREF } from "@/lib/dit";
import { ReceivedInvites } from "@/components/invites/ReceivedInvites";
import { getMembershipHistory } from "@/actions/received-invites";
import { cachedReceivedInvites } from "@/lib/received-invites";
import { redirectIfUnauthorized } from "@/lib/loaded";
import { cachedMyProjects } from "@/lib/server-data";
import { NEW_PROJECT_HREF } from "@/lib/utils";
import { Plus, SquaresFilled } from "@backshelf/icons";
import { isActionError } from "@workspace/api/lib/action-result";
import { Button } from "@workspace/ui/components/button";
import { SectionHead } from "@workspace/ui/components/layout/section-head";
import { PageHead } from "@workspace/ui/components/layout/page-head";
import { PAGE } from "@workspace/ui/lib/shell";
import type { Metadata } from "next";
import { Suspense } from "react";
import { ScrollRoot } from "@workspace/ui/components/layout/scroll-root";

export const metadata: Metadata = { title: "Projects" };

/** What someone in no project reads. */
const FIRST_PROJECT = {
  title: "Start your first project",
  body: "A project is one artist or band. Your songs, EPs and Ableton sets live inside it.",
};
const INVITED = {
  title: "You're invited",
  body: "Accept to join, or start a project of your own.",
};
const IN_NONE_NOW = {
  title: "You're not in a project right now",
  body: "If you lost access to one by mistake, ask its owner to invite you again. You can also start your own.",
};

/** The member's projects; `proxy.ts` sends a signed-out reader to `/` first. */
export default async function Page() {
  const projectsResult = await cachedMyProjects();

  if (isActionError(projectsResult)) {
    redirectIfUnauthorized(projectsResult);

    return (
      <div className={"flex h-full min-h-0 flex-col"}>
        <Suspense fallback={<TopStripFallback />}>
          <TopStrip />
        </Suspense>
        <div className={"min-h-0 flex-1"}>
          <ScrollRoot className={PAGE}>
            <PageHead
              title="Projects"
              action={
                <Button variant="ghost" asChild>
                  <AppLink href={NEW_PROJECT_HREF}>
                    <Plus />
                    New project
                  </AppLink>
                </Button>
              }
            />
            <ReadErrorState
              title="Couldn't load your projects from the server."
              detail="Your studio archive is safe. Retry when your connection stabilizes."
            />
          </ScrollRoot>
        </div>
      </div>
    );
  }

  const projects = projectsResult;
  const invites = await cachedReceivedInvites();
  const history =
    projects.length === 0 && invites.length === 0
      ? await getMembershipHistory()
      : null;
  const empty =
    invites.length > 0
      ? INVITED
      : history && !isActionError(history) && history.joinedBefore
        ? IN_NONE_NOW
        : FIRST_PROJECT;

  return (
    <div className={"flex h-full min-h-0 flex-col"}>
      <Suspense fallback={<TopStripFallback />}>
        <TopStrip />
      </Suspense>
      {projects.length === 0 ? (
        <div
          className={
            "grid min-h-0 flex-1 place-items-center overflow-y-auto bg-paper-sunk pt-(--gutter) pr-[calc(var(--gutter)+env(safe-area-inset-right))] pb-[calc(var(--gutter)+max(env(safe-area-inset-bottom),var(--dock,0px))+var(--keyboard,0px))] pl-[calc(var(--gutter)+env(safe-area-inset-left))]"
          }
        >
          <div
            className={
              "flex w-full max-w-sm flex-col items-center gap-6 text-center"
            }
          >
            <SquaresFilled className={"size-7 text-ink-faint"} />
            <div>
              <h1 className={"font-heading text-subtitle/[1.1] text-ink"}>
                {empty.title}
              </h1>
              <p className={cn("max-w-[38ch] text-body text-ink-soft", "mt-2")}>
                {empty.body}
              </p>
            </div>
            {invites.length > 0 && (
              <div className="w-full">
                <ReceivedInvites invites={invites} />
              </div>
            )}
            <div
              className={"flex flex-wrap items-center justify-center gap-2.5"}
            >
              <Button asChild>
                <AppLink href={NEW_PROJECT_HREF}>
                  <Plus />
                  New project
                </AppLink>
              </Button>
              <Button variant="outline" asChild>
                <AppLink href={DIT_SETUP_HREF}>Connect dit</AppLink>
              </Button>
            </div>
          </div>
        </div>
      ) : (
        <div className={"min-h-0 flex-1"}>
          <ScrollRoot className={PAGE}>
            <PageHead
              title="Projects"
              action={
                <Button variant="ghost" asChild>
                  <AppLink href={NEW_PROJECT_HREF}>
                    <Plus />
                    New project
                  </AppLink>
                </Button>
              }
            />
            {invites.length > 0 && (
              <section className="mb-11">
                <SectionHead count={invites.length}>INVITES</SectionHead>
                <ReceivedInvites invites={invites} />
              </section>
            )}
            <HomeProjectList projects={projects} />
          </ScrollRoot>
        </div>
      )}
    </div>
  );
}
