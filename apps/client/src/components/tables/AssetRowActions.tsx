"use client";

import { AssetActionsMenu } from "@/components/attachments/AssetActionsMenu";
import type { MusicPlayerTrack } from "@/components/music-player/types";
import { Trash } from "@backshelf/icons";
import type { AssetWithContext } from "@workspace/api/api";
import { DropdownMenuItem } from "@workspace/ui/components/dropdown-menu";
import { rowPlay, rowPlayAlways } from "@workspace/ui/components/table";

import { useSetting } from "@/lib/settings/provider";
import { useRequestRowDelete } from "./row-delete";

/**
 * The files table's leading cell: playback for an audio asset, and the menu
 * covering download, queueing and deletion. Deletion runs through the table's
 * confirmation dialog so a one-row delete and a bulk one take the same path.
 */
export function AssetRowActions({
  asset,
  projectId,
}: {
  asset: AssetWithContext;
  projectId: number;
}) {
  const requestDelete = useRequestRowDelete();
  const hoverPlay = useSetting("tables.hoverPlay");

  const playable: MusicPlayerTrack[] = [
    { asset, ownerType: "project", ownerId: projectId, projectId },
  ];

  return (
    <AssetActionsMenu
      asset={asset}
      playable={playable}
      playClassName={hoverPlay === "always" ? rowPlayAlways : rowPlay}
      destructiveItem={
        requestDelete ? (
          <DropdownMenuItem
            variant="destructive"
            onSelect={() => requestDelete([asset.id], `"${asset.name}"`)}
          >
            <Trash />
            Delete file
          </DropdownMenuItem>
        ) : null
      }
    />
  );
}
