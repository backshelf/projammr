"use client";

import { useCopyText } from "@/components/copy-text/CopyTextProvider";
import { usePins } from "@/components/pins/PinsProvider";
import { inStatusOrder } from "@/components/status/status-order";
import { RowContextMenuItems } from "@/components/tables/RowActions";
import { patchEntityFields } from "@/entities/mutations";
import { useMutate } from "@/hooks/use-mutate";
import type { Status } from "@workspace/api/api";
import { isActionError } from "@workspace/api/lib/action-result";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
} from "@workspace/ui/components/context-menu";
import { useRouter } from "next/navigation";
import type { ReactElement } from "react";
import { toast } from "sonner";

/** A track or collection standing outside a table, and what its menu needs. */
export type MenuEntity = {
  kind: "track" | "collection";
  id: number;
  title: string;
  href: string;
  /** The collection the row lists the track under, which "Play from here" plays on through. */
  collectionId?: number;
  /** Set when there is nothing in it to play. */
  noAudio?: boolean;
  /** The project's statuses, given only for someone who may set one. */
  statuses?: readonly Status[];
};

function EntityMenuItems({ entity }: { entity: MenuEntity }) {
  const { kind, id, title, href, collectionId, noAudio, statuses } = entity;
  const router = useRouter();
  const mutate = useMutate();
  const copyText = useCopyText();
  const pins = usePins();

  const setStatus = async (statusId: number) => {
    const result = await mutate(patchEntityFields(kind, id, { statusId }));
    if (isActionError(result)) {
      toast.error(`Failed to update ${kind} status.`);
    }
  };

  return (
    <RowContextMenuItems
      target={{ count: 1, label: kind }}
      config={{
        playback: { kind, id, title, collectionId, noAudio },
        onOpenPage: () => router.push(href),
        statuses: statuses && inStatusOrder(statuses),
        onSetStatus: statuses && ((statusId) => void setStatus(statusId)),
        pin: pins
          ? {
              pinned: pins.isPinned({ kind, id }),
              onToggle: () => pins.togglePin({ kind, id, title }),
            }
          : undefined,
        onCopyLink: () =>
          void copyText(new URL(href, window.location.origin).toString(), {
            success: "Link copied",
          }),
      }}
    />
  );
}

/**
 * The tables' right-click menu on a track or collection listed anywhere else:
 * the sidebar and the project home. `children` is the row itself, one element
 * that takes the trigger's props.
 */
export function EntityContextMenu({
  entity,
  children,
}: {
  entity: MenuEntity;
  children: ReactElement;
}) {
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent className="min-w-44">
        <EntityMenuItems entity={entity} />
      </ContextMenuContent>
    </ContextMenu>
  );
}
