import { getLabels } from "@/actions/labels";
import { ReadErrorState } from "@/components/feedback/ReadErrorState";
import { SettingsLabels } from "@/components/settings/SettingsLabels";
import { redirectIfUnauthorized } from "@/lib/loaded";
import { isActionError } from "@workspace/api/lib/action-result";
import { SectionHead } from "@workspace/ui/components/layout/section-head";
import type { HubPaneProps } from "./types";

/** The project's label vocabulary. */
export async function LabelsPane({ project }: HubPaneProps) {
  if (!project) return null;
  const result = await getLabels(project.id);
  if (isActionError(result)) {
    redirectIfUnauthorized(result);
    return (
      <section>
        <SectionHead>LABELS</SectionHead>
        <ReadErrorState
          title="Couldn't load project labels from the server."
          detail="Your saved labels are safe. Retry when your connection stabilizes."
        />
      </section>
    );
  }

  return <SettingsLabels projectId={project.id} labels={result} />;
}
