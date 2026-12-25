import { ArchiveProjectButton } from "@/components/project/ArchiveProjectButton";
import { DeleteProjectButton } from "@/components/project/DeleteProjectButton";
import { projectDeletionLossSentence } from "@/components/project/project-deletion";
import { AppLink } from "@/components/navigation/AppLink";
import { loaded } from "@/lib/loaded";
import { cachedProject } from "@/lib/server-data";
import { settingsHref } from "@/lib/settings/href";
import { Button } from "@workspace/ui/components/button";
import type { HubPane, HubPaneProps } from "./types";

/** The page's head names the zone, so the pane is the two gentler ways out, the warning and the delete. */
async function Danger({ project }: HubPaneProps) {
  if (!project) return null;
  const { archivedAt } = loaded(await cachedProject(project.id));

  return (
    <section className="flex flex-col items-start gap-4">
      <p className="max-w-[54ch] text-small text-pretty text-ink-soft">
        To hand {project.name} to someone else, choose Make owner in the menu
        beside them in the member list. You stay on as an admin.
      </p>
      <Button variant="outline" size="sm" className="w-full" asChild>
        <AppLink
          href={settingsHref({
            section: "project",
            projectId: project.id,
            group: "members",
          })}
        >
          Transfer ownership
        </AppLink>
      </Button>
      <ArchiveProjectButton
        projectId={project.id}
        projectName={project.name}
        archived={archivedAt !== null}
      />
      <p className="max-w-[54ch] text-small text-pretty text-ink-soft">
        {projectDeletionLossSentence(project.name)}
      </p>
      <DeleteProjectButton projectId={project.id} projectName={project.name} />
    </section>
  );
}

/** Handing over, archiving or deleting the project, for its owner alone. */
export const DangerPane: HubPane = {
  id: "danger",
  section: "project",
  label: "Danger zone",
  order: 60,
  minRole: "owner",
  Content: Danger,
};
