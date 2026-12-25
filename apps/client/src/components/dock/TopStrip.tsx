import { AccountSheet } from "@/components/dock/AccountSheet";
import { BackLink } from "@/components/dock/BackLink";
import { ProjectSwitcherSheet } from "@/components/dock/ProjectSwitcherSheet";
import { QuickCreateSheet } from "@/components/dock/QuickCreateSheet";
import { JobsTraySheet } from "@/components/jobs/JobsTray";
import { cachedReceivedInvites } from "@/lib/received-invites";
import { roleSatisfies } from "@/lib/roles";
import { cachedShellData } from "@/lib/server-data";
import { hrefFromParsedRoute } from "@/lib/utils";
import type { MemberRole, Project } from "@workspace/api/api";

type ProjectSummary = Pick<Project, "id" | "name" | "image"> & {
  role?: MemberRole;
};

/**
 * Placeholder rendered while `TopStrip` streams in, holding the same top
 * safe-area inset so the page below never jumps vertically on hydration.
 */
export function TopStripFallback() {
  return (
    <div
      className={
        "min-h-[calc(2.75rem+env(safe-area-inset-top))] shrink-0 border-b border-rule bg-paper pt-[env(safe-area-inset-top)] md:hidden [[data-offline]_&]:min-h-11 [[data-offline]_&]:pt-0"
      }
      aria-hidden
    >
      <div className="h-11" />
    </div>
  );
}

/**
 * The phone's top chrome: the project switcher on the left, the account menu
 * on the right. It sits in normal flow above the page rather than fixed, so a
 * page's own masthead is never covered. `min-h-11` (not a fixed height) keeps
 * the content row 44px tall regardless of the top inset — border-box would
 * otherwise take a notched phone's safe-area padding out of a fixed height
 * and leave nothing for the content.
 *
 * With no project open the strip still renders — it is the only way to reach
 * the projects you already have from a page that has none.
 *
 * `back` is for the pages outside any project (`/settings`, `/project/new`):
 * an installed PWA has no browser chrome to go back with, so the name slot
 * becomes a back affordance that uses history back within the app and falls
 * back to the last project on cold landings.
 */
export async function TopStrip({
  project,
  back = false,
}: {
  project?: ProjectSummary;
  back?: boolean;
}) {
  const [{ user, projects, currentProject }, invites] = await Promise.all([
    cachedShellData(),
    cachedReceivedInvites(),
  ]);
  const activeProject = project ?? currentProject;
  const canEdit = activeProject?.role
    ? roleSatisfies(activeProject.role, "editor")
    : false;
  const backHref = currentProject
    ? hrefFromParsedRoute({ kind: "project" }, currentProject.id)
    : "/";

  return (
    <div
      className={
        "flex min-h-11 shrink-0 items-center justify-between gap-2 border-b border-rule bg-paper pt-[env(safe-area-inset-top)] pr-[calc(var(--gutter)+env(safe-area-inset-right))] pl-[calc(var(--gutter)+env(safe-area-inset-left))] select-none [-webkit-touch-callout:none] md:hidden [[data-offline]_&]:pt-0"
      }
    >
      {back ? (
        <BackLink href={backHref} />
      ) : (
        <ProjectSwitcherSheet
          projects={projects}
          invites={invites}
          currentProject={activeProject}
        />
      )}
      <div className={"flex items-center gap-1"}>
        {user && (
          <QuickCreateSheet
            projectId={activeProject?.id ?? null}
            canEdit={canEdit}
          />
        )}
        <JobsTraySheet />
        {user && <AccountSheet user={user} />}
      </div>
    </div>
  );
}
