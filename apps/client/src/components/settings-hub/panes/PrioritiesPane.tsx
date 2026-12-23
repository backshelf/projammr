import { getPriorityLevels } from "@/actions/priorities";
import { ReadErrorState } from "@/components/feedback/ReadErrorState";
import { SettingsPriorities } from "@/components/settings/SettingsPriorities";
import { redirectIfUnauthorized } from "@/lib/loaded";
import { isActionError } from "@workspace/api/lib/action-result";
import { SectionHead } from "@workspace/ui/components/layout/section-head";
import type { HubPane, HubPaneProps } from "./types";

async function Priorities({ project }: HubPaneProps) {
  if (!project) return null;
  const result = await getPriorityLevels(project.id);
  if (isActionError(result)) {
    redirectIfUnauthorized(result);
    return (
      <section>
        <SectionHead>PRIORITIES</SectionHead>
        <ReadErrorState
          title="Couldn't load priority levels from the server."
          detail="Your saved priority scale is safe. Retry when your connection stabilizes."
        />
      </section>
    );
  }

  return <SettingsPriorities projectId={project.id} levels={result} />;
}

/** The project's priority scale. */
export const PrioritiesPane: HubPane = {
  id: "priorities",
  section: "project",
  label: "Priorities",
  order: 25,
  minRole: "viewer",
  Content: Priorities,
};
