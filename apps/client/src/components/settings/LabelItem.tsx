"use client";

import { deleteLabel } from "@/actions/labels";
import { ColourItem, ColourRowAction } from "@/components/settings/ColourItem";
import SettingsLabelForm from "@/components/settings/SettingsLabelForm";
import { useDeleteGate } from "@/hooks/use-delete-gate";
import { Trash } from "@backshelf/icons";
import { AppLink } from "@/components/navigation/AppLink";
import { TABLE_PARAM, withFilters } from "@/lib/table-params";
import { hrefFromParsedRoute } from "@/lib/utils";
import type { LabelUsage } from "@workspace/api/api";
import { pluralizeCount } from "@workspace/session-diff/format";
import { isActionError } from "@workspace/api/lib/action-result";
import { ConfirmDeleteDialog } from "@workspace/ui/components/confirm-delete-dialog";
import { useState } from "react";
import { toast } from "sonner";

/**
 * What carries the label. The track count opens those tracks, the one list
 * with a label filter; the counts take in archived rows, so it shows them too.
 */
function LabelUses({
  label,
  projectId,
}: {
  label: LabelUsage;
  projectId: number;
}) {
  const { tracks, collections, sessions } = label.counts;
  if (tracks + collections + sessions === 0) return "Not used yet";

  const rest = [
    collections > 0 && pluralizeCount(collections, "collection"),
    sessions > 0 && pluralizeCount(sessions, "session"),
  ].filter(Boolean);

  return (
    <>
      {"Used on "}
      {tracks > 0 && (
        <AppLink
          href={`${withFilters(
            hrefFromParsedRoute({ kind: "track-all" }, projectId),
            { label: label.id }
          )}&${TABLE_PARAM.archived}=include`}
          className="underline underline-offset-2 hover:no-underline focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-current"
        >
          {pluralizeCount(tracks, "track")}
        </AppLink>
      )}
      {tracks > 0 && rest.length > 0 && ", "}
      {rest.join(", ")}
    </>
  );
}

export function LabelItem({
  label,
  projectId,
  canEdit,
}: {
  label: LabelUsage;
  projectId: number;
  canEdit: boolean;
}) {
  const [deleting, setDeleting] = useState(false);

  const handleDelete = async () => {
    setDeleting(true);
    const result = await deleteLabel(projectId, label.id);
    if (isActionError(result)) {
      toast.error(result.error);
      setDeleting(false);
    } else {
      toast.success("Label deleted");
    }
  };
  const deletion = useDeleteGate("label", handleDelete);

  return (
    <ColourItem
      name={label.name}
      colour={label.colourHex}
      title={label.name}
      meta={<LabelUses label={label} projectId={projectId} />}
      canEdit={canEdit}
      remove={
        <>
          <ColourRowAction
            onClick={() => deletion.request()}
            disabled={deleting}
            aria-label={`Delete ${label.name}`}
          >
            <Trash size={16} />
          </ColourRowAction>
          <ConfirmDeleteDialog
            {...deletion.dialog}
            title={`Delete “${label.name}”?`}
            description="The label comes off every track, collection and session it is on."
            confirmLabel="Delete label"
          />
        </>
      }
      renderForm={(close) => (
        <SettingsLabelForm
          projectId={projectId}
          mode="edit"
          label={label}
          onDone={close}
        />
      )}
    />
  );
}
