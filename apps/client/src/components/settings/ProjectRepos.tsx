import { getProjectRepos } from "@/actions/repos";
import { ProjectReposList } from "@/components/settings/ProjectReposList";
import { projectRepoItems } from "@/lib/repo-copy";
import { isActionError } from "@workspace/api/lib/action-result";
import { SectionHead } from "@workspace/ui/components/layout/section-head";
import type { Formatters } from "@workspace/ui/lib/formatters";

/**
 * The project's dit repositories, each opening its repo page. Renders nothing
 * while the project has none, so Assets keeps its shape for a project that has
 * never been pushed to.
 */
export async function ProjectRepos({
  projectId,
  format,
}: {
  projectId: number;
  format: Pick<Formatters, "relative" | "bytes">;
}) {
  const repos = await getProjectRepos(projectId);
  if (isActionError(repos) || repos.length === 0) return null;

  return (
    <section id="repos" className="scroll-mt-24">
      <SectionHead count={repos.length}>REPOSITORIES</SectionHead>
      <ProjectReposList
        projectId={projectId}
        repos={projectRepoItems(repos, format)}
      />
    </section>
  );
}
