import { getRelationTypes } from "@/actions/relation-types";
import { ReadErrorState } from "@/components/feedback/ReadErrorState";
import { SettingsRelationTypes } from "@/components/settings/SettingsRelationTypes";
import { redirectIfUnauthorized } from "@/lib/loaded";
import { roleSatisfies } from "@/lib/roles";
import { isActionError } from "@workspace/api/lib/action-result";
import { SectionHead } from "@workspace/ui/components/layout/section-head";
import type { HubPane, HubPaneProps } from "./types";

async function RelationTypes({ project }: HubPaneProps) {
  if (!project) return null;
  const result = await getRelationTypes(project.id);
  if (isActionError(result)) {
    redirectIfUnauthorized(result);
    return (
      <section>
        <SectionHead>RELATION TYPES</SectionHead>
        <ReadErrorState
          title="Couldn't load relation types from the server."
          detail="Your saved relation types are safe. Retry when your connection stabilizes."
        />
      </section>
    );
  }

  return (
    <SettingsRelationTypes
      projectId={project.id}
      relationTypes={result}
      canEdit={roleSatisfies(project.role, "editor")}
    />
  );
}

/** The project's own relation types: what a track relation can be named. */
export const RelationTypesPane: HubPane = {
  id: "relation-types",
  section: "project",
  label: "Relation types",
  order: 23,
  minRole: "viewer",
  Content: RelationTypes,
};
