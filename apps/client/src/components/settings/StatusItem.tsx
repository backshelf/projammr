"use client";

import { deleteStatus } from "@/actions/statuses";
import { ColourItem, ColourRowAction } from "@/components/settings/ColourItem";
import SettingsStatusForm from "@/components/settings/SettingsStatusForm";
import { useDeleteGate } from "@/hooks/use-delete-gate";
import { ChevronDown, ChevronUp, Trash } from "@backshelf/icons";
import type { Status } from "@workspace/api/api";
import { isActionError } from "@workspace/api/lib/action-result";
import { ConfirmDeleteDialog } from "@workspace/ui/components/confirm-delete-dialog";
import { cn } from "@workspace/ui/lib/utils";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

/* Not `disabled` while a move saves: that would drop the focus a keyboard user
   is moving the status with. An arrow that cannot move is dim, and hides with
   the row's other actions where they wait for a hover. */
const MOVE_BUTTON = cn(
  "disabled:opacity-30 aria-disabled:cursor-default aria-disabled:opacity-30",
  "fine:disabled:opacity-0 fine:aria-disabled:opacity-0",
  "fine:group-hover:disabled:opacity-30 fine:group-hover:aria-disabled:opacity-30",
  "fine:group-focus-within:disabled:opacity-30 fine:group-focus-within:aria-disabled:opacity-30"
);

/**
 * One status in the settings list, filled with its own colour, and for an
 * editor its arrows, pencil and bin.
 */
export function StatusItem({
  status,
  projectId,
  canEdit,
  isFirst,
  isLast,
  movePending,
  onMove,
  takeMoveFocus,
  heir,
}: {
  status: Status;
  projectId: number;
  canEdit: boolean;
  isFirst: boolean;
  isLast: boolean;
  /** A move is being saved: every arrow waits for it. */
  movePending: boolean;
  onMove: (direction: -1 | 1) => void;
  /** Which arrow of this status moved it, once, so it takes focus back. */
  takeMoveFocus: (statusId: number) => -1 | 1 | null;
  /** The status that takes this one's tracks and collections when it is
   *  deleted; the project's only status has none, so it stays. */
  heir: Status | undefined;
}) {
  const [deleting, setDeleting] = useState(false);
  const upRef = useRef<HTMLButtonElement>(null);
  const downRef = useRef<HTMLButtonElement>(null);

  // A move re-places the row in the DOM, which drops the focus its arrow
  // held. The arrow takes it back, or its twin at the end of the list.
  useEffect(() => {
    const direction = takeMoveFocus(status.id);
    if (direction === null) return;
    const upward = direction < 0 ? !isFirst : isLast;
    (upward ? upRef : downRef).current?.focus();
  });

  const handleDelete = async () => {
    setDeleting(true);
    const result = await deleteStatus(status.id);
    if (isActionError(result)) {
      toast.error(result.error);
      setDeleting(false);
    } else {
      toast.success("Status deleted");
    }
  };
  const deletion = useDeleteGate("status", handleDelete);

  return (
    <ColourItem
      name={status.name}
      colour={status.colourHex}
      percentage={status.percentage}
      title={status.name.toUpperCase()}
      meta={status.description}
      trailing={`${status.percentage}%`}
      canEdit={canEdit}
      actions={
        <>
          <ColourRowAction
            ref={upRef}
            className={MOVE_BUTTON}
            disabled={isFirst}
            aria-disabled={movePending || undefined}
            aria-label={`Move ${status.name} up`}
            onClick={() => {
              if (!movePending) onMove(-1);
            }}
          >
            <ChevronUp size={16} />
          </ColourRowAction>
          <ColourRowAction
            ref={downRef}
            className={MOVE_BUTTON}
            disabled={isLast}
            aria-disabled={movePending || undefined}
            aria-label={`Move ${status.name} down`}
            onClick={() => {
              if (!movePending) onMove(1);
            }}
          >
            <ChevronDown size={16} />
          </ColourRowAction>
        </>
      }
      remove={
        heir && (
          <>
            <ColourRowAction
              onClick={() => deletion.request()}
              disabled={deleting}
              aria-label={`Delete ${status.name}`}
            >
              <Trash size={16} />
            </ColourRowAction>
            <ConfirmDeleteDialog
              {...deletion.dialog}
              title={`Delete “${status.name}”?`}
              description={`Every track and collection at this status moves to “${heir.name}”.`}
              confirmLabel="Delete status"
            />
          </>
        )
      }
      renderForm={(close) => (
        <SettingsStatusForm
          projectId={projectId}
          mode="edit"
          status={status}
          onDone={close}
        />
      )}
    />
  );
}
