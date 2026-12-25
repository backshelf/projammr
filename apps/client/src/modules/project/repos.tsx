import { Breadcrumbs } from "@/components/layout/Breadcrumbs";
import { AppLink } from "@/components/navigation/AppLink";
import { DocsLink } from "@/components/navigation/DocsLink";
import { ProjectReposList } from "@/components/settings/ProjectReposList";
import { cachedFormatters } from "@/lib/formatters";
import { loaded } from "@/lib/loaded";
import {
  combinedRepoStorage,
  projectRepoItems,
  storageLine,
} from "@/lib/repo-copy";
import { cachedProject, cachedProjectRepos } from "@/lib/server-data";
import { settingsHref } from "@/lib/settings/href";
import { createBreadcrumbs, hrefFromParsedRoute } from "@/lib/utils";
import { isActionError } from "@workspace/api/lib/action-result";
import { PageHead } from "@workspace/ui/components/layout/page-head";
import { ScrollRoot } from "@workspace/ui/components/layout/scroll-root";
import { SectionHead } from "@workspace/ui/components/layout/section-head";
import { PAGE } from "@workspace/ui/lib/shell";
import { DOCS } from "@workspace/ui/lib/site";

export default async function ReposPage({ projectId }: { projectId: number }) {
  const [projectResult, reposResult, format] = await Promise.all([
    cachedProject(projectId),
    cachedProjectRepos(projectId),
    cachedFormatters(projectId),
  ]);

  const project = loaded(projectResult);
  const href = hrefFromParsedRoute({ kind: "repos" }, projectId);
  const failed = isActionError(reposResult);
  const repos = failed ? [] : reposResult;

  const lede = failed
    ? undefined
    : repos.length === 0
      ? "0 repositories synced from dit"
      : `${repos.length} ${repos.length === 1 ? "repository" : "repositories"} · ${storageLine(combinedRepoStorage(repos), format)}`;

  return (
    <ScrollRoot className={PAGE}>
      <PageHead
        crumbs={
          <Breadcrumbs
            crumbs={[
              ...createBreadcrumbs(project),
              { label: "Repositories", href },
            ]}
          />
        }
        title="Repositories"
        lede={lede}
      />
      <section>
        <SectionHead count={repos.length > 0 ? repos.length : undefined}>
          REPOSITORIES
        </SectionHead>
        {failed ? (
          <p
            role="alert"
            className="border-t border-rule py-4 text-small text-ink-soft"
          >
            {reposResult.error || "Could not load repositories."}
          </p>
        ) : repos.length === 0 ? (
          <div className="space-y-3 border-t border-rule pt-4">
            <p className="max-w-[54ch] text-body text-ink-soft">
              <span className="text-ink">No repositories yet.</span> Track an
              Ableton project folder with dit to sync sets, commits, and samples
              here.
            </p>
            <div className="flex flex-wrap items-center gap-2 text-small text-ink-soft">
              <DocsLink href={DOCS.installDit}>Set up dit</DocsLink>
              <span aria-hidden="true" className="text-ink-faint">
                ·
              </span>
              <AppLink
                href={`${hrefFromParsedRoute({ kind: "session-all" }, projectId)}?inDit=false`}
                className="text-ink underline decoration-rule underline-offset-4 motion-ink hover:decoration-ink-soft focus-visible:decoration-ink coarse:inline-flex coarse:min-h-11 coarse:items-center"
              >
                Sessions not in dit
              </AppLink>
              <span aria-hidden="true" className="text-ink-faint">
                ·
              </span>
              <AppLink
                href={settingsHref({ section: "devices" })}
                className="text-ink underline decoration-rule underline-offset-4 motion-ink hover:decoration-ink-soft focus-visible:decoration-ink coarse:inline-flex coarse:min-h-11 coarse:items-center"
              >
                Manage devices
              </AppLink>
            </div>
          </div>
        ) : (
          <ProjectReposList
            projectId={projectId}
            repos={projectRepoItems(repos, format)}
          />
        )}
      </section>
    </ScrollRoot>
  );
}
