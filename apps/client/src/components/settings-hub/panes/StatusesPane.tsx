import { getStatuses } from "@/actions/statuses";
import { ReadErrorState } from "@/components/feedback/ReadErrorState";
import { SettingsStatuses } from "@/components/settings/SettingsStatuses";
import { redirectIfUnauthorized } from "@/lib/loaded";
import { isActionError } from "@workspace/api/lib/action-result";
import { SectionHead } from "@workspace/ui/components/layout/section-head";
import type { HubPaneProps } from "./types";

/** The project's own statuses, beside the instance's shared ones. */
export async function StatusesPane({ project }: HubPaneProps) {
  if (!project) return null;
  const result = await getStatuses(project.id);
  if (isActionError(result)) {
    redirectIfUnauthorized(result);
    return (
      <section>
        <SectionHead>STATUSES</SectionHead>
        <ReadErrorState
          title="Couldn't load project statuses from the server."
          detail="Your saved statuses are safe. Retry when your connection stabilizes."
        />
      </section>
    );
  }

  return <SettingsStatuses projectId={project.id} statuses={result} />;
}
