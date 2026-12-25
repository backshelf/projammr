import { Breadcrumbs } from "@/components/layout/Breadcrumbs";
import { AppLink } from "@/components/navigation/AppLink";
import { GetDitLink } from "@/components/dit/GetDitLink";
import { PushSamplesEverywhere } from "@/components/repo/PushSamplesEverywhere";
import { ProjectReposList } from "@/components/settings/ProjectReposList";
import { isManualSet } from "@/lib/daw";
import { cachedFormatters } from "@/lib/formatters";
import { loaded } from "@/lib/loaded";
import {
  combinedRepoStorage,
  combinedUnstored,
  projectRepoItems,
  storageLine,
  unstoredNote,
  uploadEstimate,
} from "@/lib/repo-copy";
import { roleSatisfies } from "@/lib/roles";
import {
  cachedProject,
  cachedProjectRepos,
  cachedSessionSummaries,
} from "@/lib/server-data";
import { settingsHref } from "@/lib/settings/href";
import { createBreadcrumbs, hrefFromParsedRoute } from "@/lib/utils";
import { isActionError } from "@workspace/api/lib/action-result";
import { pluralizeCount } from "@workspace/session-diff/format";
import { PageHead } from "@workspace/ui/components/layout/page-head";
import { ScrollRoot } from "@workspace/ui/components/layout/scroll-root";
import { SectionHead } from "@workspace/ui/components/layout/section-head";
import { PAGE } from "@workspace/ui/lib/shell";

/** How many of the project's DAW sets no repository holds, linking to them. */
function OutsideDitLink({
  projectId,
  count,
}: {
  projectId: number;
  count: number;
}) {
  return (
    <AppLink
      href={`${hrefFromParsedRoute({ kind: "session-all" }, projectId)}?inDit=false`}
      className="text-ink underline decoration-rule underline-offset-4 motion-ink hover:decoration-ink-soft focus-visible:decoration-ink coarse:inline-flex coarse:min-h-11 coarse:items-center"
    >
      {pluralizeCount(count, "DAW set")} {count === 1 ? "is" : "are"} not in dit
    </AppLink>
  );
}

export default async function ReposPage({ projectId }: { projectId: number }) {
  const [projectResult, reposResult, sessions, format] = await Promise.all([
    cachedProject(projectId),
    cachedProjectRepos(projectId),
    cachedSessionSummaries(projectId),
    cachedFormatters(projectId),
  ]);

  const project = loaded(projectResult);
  const href = hrefFromParsedRoute({ kind: "repos" }, projectId);
  const failed = isActionError(reposResult);
  const repos = failed ? [] : reposResult;

  const adopted = new Set(
    repos.flatMap((repo) => repo.sets.map((set) => set.sessionId))
  );
  const outsideDit =
    failed || isActionError(sessions)
      ? 0
      : sessions.filter((set) => !isManualSet(set) && !adopted.has(set.id))
          .length;
  const combined = {
    storage: combinedRepoStorage(repos),
    unstoredSamples: combinedUnstored(repos),
  };
  const unstored = unstoredNote(combined);
  const switchedOff = repos.filter((repo) => !repo.pushSamples);

  const lede = failed
    ? undefined
    : repos.length === 0
      ? "0 repositories synced from dit"
      : `${repos.length} ${repos.length === 1 ? "repository" : "repositories"} · ${storageLine(combined.storage, format)}`;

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
              Ableton project folder with dit, the desktop app, to sync sets,
              commits, and samples here.
            </p>
            <div className="flex flex-wrap items-center gap-2 text-small text-ink-soft">
              <GetDitLink />
              {outsideDit > 0 && (
                <>
                  <span aria-hidden="true" className="text-ink-faint">
                    ·
                  </span>
                  <OutsideDitLink projectId={projectId} count={outsideDit} />
                </>
              )}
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
          <div className="flex flex-col gap-4">
            {unstored && (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-small">
                <p className="text-pretty text-ink-soft">{unstored}</p>
                {switchedOff.length > 0 &&
                  roleSatisfies(project.role, "editor") && (
                    <div className="flex flex-wrap items-center gap-2">
                      <PushSamplesEverywhere projectId={projectId} />
                      <span className="text-micro text-ink-soft tabular-nums">
                        {uploadEstimate(combinedUnstored(switchedOff), format)}
                      </span>
                    </div>
                  )}
              </div>
            )}
            <ProjectReposList
              projectId={projectId}
              repos={projectRepoItems(repos, format)}
            />
            {outsideDit > 0 && (
              <p className="text-small">
                <OutsideDitLink projectId={projectId} count={outsideDit} />
              </p>
            )}
          </div>
        )}
      </section>
    </ScrollRoot>
  );
}
