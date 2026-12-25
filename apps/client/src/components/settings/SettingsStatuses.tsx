"use client";

import { reorderStatuses } from "@/actions/statuses";
import { ColourList } from "@/components/settings/ColourList";
import SettingsStatusForm from "@/components/settings/SettingsStatusForm";
import { startingColour } from "@/components/settings/starting-colour";
import { StatusItem } from "@/components/settings/StatusItem";
import { inStatusOrder } from "@/components/status/status-order";
import { useProjectRole } from "@/hooks/use-project-role";
import type { Status } from "@workspace/api/api";
import { isActionError } from "@workspace/api/lib/action-result";
import { useOptimistic, useRef, useState, useTransition } from "react";
import { toast } from "sonner";

/**
 * A project's statuses in the order menus, tables and boards list them. An
 * editor adds, edits, moves and deletes them; the order is theirs to set and
 * says nothing about the percentage. A move shows at once and falls back to
 * the server's order when it is refused.
 */
export function SettingsStatuses({
  projectId,
  statuses,
}: {
  projectId: number;
  statuses: Status[];
}) {
  const canEdit = useProjectRole()?.can("editor") ?? false;
  const [ordered, setOrdered] = useOptimistic(inStatusOrder(statuses));
  const [moving, startMove] = useTransition();
  const [announcement, setAnnouncement] = useState("");
  const moveFocusRef = useRef<{ statusId: number; direction: -1 | 1 }>(null);

  const takeMoveFocus = (statusId: number) => {
    const request = moveFocusRef.current;
    if (request?.statusId !== statusId) return null;
    moveFocusRef.current = null;
    return request.direction;
  };

  const move = (index: number, direction: -1 | 1) => {
    const status = ordered[index];
    const passed = ordered[index + direction];
    if (moving || !status || !passed) return;
    moveFocusRef.current = { statusId: status.id, direction };
    setAnnouncement(
      `${status.name} moved ${direction < 0 ? "above" : "below"} ${passed.name}`
    );
    const next = ordered.with(index, passed).with(index + direction, status);
    startMove(async () => {
      setOrdered(next);
      const result = await reorderStatuses(
        projectId,
        next.map(({ id }) => id)
      );
      if (isActionError(result)) toast.error(result.error);
    });
  };

  return (
    <>
      <ColourList
        heading="STATUSES"
        noun="status"
        canEdit={canEdit}
        empty={ordered.length === 0}
        renderAddForm={(close) => (
          <SettingsStatusForm
            projectId={projectId}
            mode="create"
            colour={startingColour(ordered.map((status) => status.colourHex))}
            onDone={close}
          />
        )}
      >
        {ordered.map((status, index) => (
          <StatusItem
            key={status.id}
            status={status}
            projectId={projectId}
            canEdit={canEdit}
            isFirst={index === 0}
            isLast={index === ordered.length - 1}
            movePending={moving}
            onMove={(direction) => move(index, direction)}
            takeMoveFocus={takeMoveFocus}
            heir={ordered.find((other) => other.id !== status.id)}
          />
        ))}
      </ColourList>
      <p role="status" className="sr-only">
        {announcement}
      </p>
    </>
  );
}
