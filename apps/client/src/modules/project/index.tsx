import { cachedProject, cachedRepo } from "@/lib/server-data";
import { parseTableQuery } from "@/lib/table-params";
import FeedbackPage from "@/modules/project/feedback";
import ProjectPage from "@/modules/project/page";
import PluginsPage from "@/modules/project/plugins";
import RepoPage from "@/modules/project/repo";
import ReposPage from "@/modules/project/repos";
import SamplesPage from "@/modules/project/samples";
import TrashPage from "@/modules/project/trash";
import { flagOr, routeModule } from "@/modules/route-module";
import { isActionError } from "@workspace/api/lib/action-result";

export const projectRoutes = {
  project: routeModule<"project">({
    loadTitle: async ({ projectId }) => {
      const project = await cachedProject(projectId);
      return isActionError(project) ? undefined : project.name;
    },
    Page: ({ route, searchParams }) => (
      <ProjectPage
        projectId={route.projectId}
        query={parseTableQuery(searchParams)}
        library={flagOr(searchParams.library, undefined)}
      />
    ),
  }),
  feedback: routeModule<"feedback">({
    title: "Feedback",
    Page: ({ route, searchParams }) => (
      <FeedbackPage projectId={route.projectId} searchParams={searchParams} />
    ),
  }),
  plugins: routeModule<"plugins">({
    title: "Plugins",
    Page: ({ route, searchParams }) => (
      <PluginsPage projectId={route.projectId} searchParams={searchParams} />
    ),
  }),
  repos: routeModule<"repos">({
    title: "Repositories",
    Page: ({ route }) => <ReposPage projectId={route.projectId} />,
  }),
  repo: routeModule<"repo">({
    loadTitle: async ({ projectId, repoId }) => {
      const repo = await cachedRepo(repoId);
      if (isActionError(repo) || repo.projectId !== projectId) {
        return undefined;
      }
      return repo.name;
    },
    Page: ({ route }) => (
      <RepoPage projectId={route.projectId} repoId={route.repoId} />
    ),
  }),
  samples: routeModule<"samples">({
    title: "Samples",
    Page: ({ route, searchParams }) => (
      <SamplesPage projectId={route.projectId} searchParams={searchParams} />
    ),
  }),
  trash: routeModule<"trash">({
    title: "Trash",
    Page: ({ route }) => <TrashPage projectId={route.projectId} />,
  }),
};
