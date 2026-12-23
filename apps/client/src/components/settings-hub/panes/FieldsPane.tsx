import { getCustomFields } from "@/actions/custom-fields";
import { SettingsFields } from "@/components/settings/SettingsFields";
import { redirectIfUnauthorized } from "@/lib/loaded";
import { isActionError } from "@workspace/api/lib/action-result";
import type { HubPane, HubPaneProps } from "./types";

async function Fields({ project }: HubPaneProps) {
  if (!project) return null;
  const [trackFields, collectionFields] = await Promise.all([
    getCustomFields(project.id, "track"),
    getCustomFields(project.id, "collection"),
  ]);
  if (isActionError(trackFields)) redirectIfUnauthorized(trackFields);
  if (isActionError(collectionFields)) redirectIfUnauthorized(collectionFields);

  return (
    <SettingsFields
      projectId={project.id}
      trackFields={isActionError(trackFields) ? [] : trackFields}
      trackFieldsError={isActionError(trackFields) ? trackFields.error : null}
      collectionFields={isActionError(collectionFields) ? [] : collectionFields}
      collectionFieldsError={
        isActionError(collectionFields) ? collectionFields.error : null
      }
    />
  );
}

/** The project's custom fields on tracks and collections. */
export const FieldsPane: HubPane = {
  id: "fields",
  section: "project",
  label: "Fields",
  order: 27,
  minRole: "viewer",
  Content: Fields,
};
