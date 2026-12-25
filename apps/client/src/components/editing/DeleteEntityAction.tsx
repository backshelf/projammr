"use client";

import { useEntityKey } from "@/components/commands/entity-surface";
import { ENTITIES } from "@/entities";
import { removeEntity } from "@/entities/mutations";
import { useDeleteGate } from "@/hooks/use-delete-gate";
import { applyMutation } from "@/lib/mutation";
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
  loss,
}: {
  kind: TableEntityKind;
  projectId: number;
  id: number;
  title: string;
  /** What goes with it, for the confirm (`DELETION_LOSS`). */
  loss: string;
}) {
  const router = useRouter();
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
    toast.success(`Deleted ${title}`);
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
        description={loss}
      />
    </>
  );
}
