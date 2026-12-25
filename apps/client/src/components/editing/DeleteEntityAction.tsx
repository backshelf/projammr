"use client";

import { useEntityKey } from "@/components/commands/entity-surface";
import { useRemoveOwnedAudio } from "@/components/music-player/player-hooks";
import { ENTITIES } from "@/entities";
import { DELETE_CONFIRM } from "@/entities/deletion-copy";
import { removeEntity } from "@/entities/mutations";
import { undoDelete } from "@/entities/trash";
import { useDeleteGate } from "@/hooks/use-delete-gate";
import { toastActionResult } from "@/lib/action-toast";
import { applyMutation } from "@/lib/mutation";
import { useFeedbackPolicy } from "@/lib/policies/provider";
import { hrefFromParsedRoute } from "@/lib/utils";
import type { TableEntityKind } from "@workspace/api/api";
import { isActionError } from "@workspace/api/lib/action-result";
import { ConfirmDeleteDialog } from "@workspace/ui/components/confirm-delete-dialog";
import { SectionAction } from "@workspace/ui/components/layout/empty-section";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

/**
 * "Delete track" at the foot of an entity page's rail: the same confirm a
 * table's row asks, then the kind's own list, since the page it was on has
 * nothing left to show.
 */
export function DeleteEntityAction({
  kind,
  projectId,
  id,
  title,
}: {
  kind: TableEntityKind;
  projectId: number;
  id: number;
  title: string;
}) {
  const router = useRouter();
  const removeOwnedAudio = useRemoveOwnedAudio();
  const { undoWindowMs } = useFeedbackPolicy();
  const { listRoute, nouns } = ENTITIES[kind];

  // The deleted row's page has nothing left to render, so the route the
  // delete invalidates is the list it lands on, never this one.
  const handleDelete = async () => {
    const listHref = hrefFromParsedRoute(listRoute, projectId);
    const result = await applyMutation(removeEntity(kind, id), {
      refresh: () => router.push(listHref),
    });
    if (isActionError(result)) {
      toast.error(`Could not delete ${title}: ${result.error}`);
      return;
    }
    removeOwnedAudio(kind, [id]);
    const undo = undoDelete((mutation) => applyMutation(mutation, router), {
      kind,
      projectId,
      ids: [id],
      title,
    });
    toastActionResult(
      {
        ok: true,
        message: undo ? `Moved ${title} to the trash` : `Deleted ${title}`,
        undo,
      },
      undoWindowMs
    );
  };
  const deletion = useDeleteGate(kind, handleDelete);
  useEntityKey("delete", () => deletion.request());

  return (
    <>
      <SectionAction
        className={"text-danger"}
        onClick={() => deletion.request()}
      >
        Delete {nouns.singular}
      </SectionAction>
      <ConfirmDeleteDialog
        {...deletion.dialog}
        title={`Delete ${title}?`}
        {...DELETE_CONFIRM[kind](1)}
      />
    </>
  );
}
