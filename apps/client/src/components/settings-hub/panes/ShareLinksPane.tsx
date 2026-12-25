import { listProjectSharelinks } from "@/actions/sharelinks";
import { ReadErrorState } from "@/components/feedback/ReadErrorState";
import { ProjectShareLinks } from "@/components/sharing/ProjectShareLinks";
import { redirectIfUnauthorized } from "@/lib/loaded";
import { isActionError } from "@workspace/api/lib/action-result";
import type { HubPane, HubPaneProps } from "./types";

async function ShareLinks({ project }: HubPaneProps) {
  if (!project) return null;
  const links = await listProjectSharelinks(project.id);
  if (isActionError(links)) {
    redirectIfUnauthorized(links);
    return (
      <ReadErrorState
        title="Couldn't load share links from the server."
        detail="The links themselves still work. Try again in a moment."
      />
    );
  }
  return <ProjectShareLinks projectId={project.id} links={links} />;
}

/** Every share link in the project, to find one and turn it off. */
export const ShareLinksPane: HubPane = {
  id: "share-links",
  section: "project",
  label: "Share links",
  order: 85,
  minRole: "editor",
  Content: ShareLinks,
};
