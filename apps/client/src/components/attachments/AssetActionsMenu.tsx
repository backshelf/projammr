"use client";

import {
  AssetProvenancePopover,
  type ProvenanceAsset,
  useMenuDetails,
} from "@/components/attachments/AssetProvenance";
import { usePlayerActions } from "@/components/music-player/player-hooks";
import type {
  MusicPlayerTrack,
  PlayableAsset,
} from "@/components/music-player/types";
import { DownloadAssetDialog } from "@/components/uploads/DownloadAssetDialog";
import {
  DotsVertical,
  Download as DownloadIcon,
  InfoCircle,
  PlayFilled,
} from "@backshelf/icons";
import { isAudioFileName } from "@workspace/api/lib/upload";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@workspace/ui/components/dropdown-menu";
import { IconButton } from "@workspace/ui/components/icon-button";
import { rowPlay } from "@workspace/ui/components/table";
import { useLatestRef } from "@workspace/ui/hooks/use-latest-ref";
import { cn } from "@workspace/ui/lib/utils";
import { type ReactNode, useEffect, useRef, useState } from "react";

/**
 * Shared playback triggers, overflow menu, provenance popover handoff, and
 * download dialog for an asset across attachment cards and the project files
 * table.
 */
export function AssetActionsMenu({
  asset,
  playable,
  playClassName = rowPlay,
  triggerDisabled,
  onMenuOpenChange,
  onOverlayOpenChange,
  audioExtraItems,
  detachItem,
  destructiveItem,
}: {
  asset: ProvenanceAsset & PlayableAsset;
  playable: MusicPlayerTrack[];
  playClassName?: string;
  triggerDisabled?: boolean;
  onMenuOpenChange?: (open: boolean) => void;
  onOverlayOpenChange?: (open: boolean) => void;
  audioExtraItems?: ReactNode;
  /** Takes the file off where it is shown; sits above the delete. */
  detachItem?: ReactNode;
  destructiveItem?: ReactNode;
}) {
  const { playNow, playNext, enqueue } = usePlayerActions();
  const [menuOpen, setMenuOpen] = useState(false);
  const [downloadOpen, setDownloadOpen] = useState(false);
  const {
    detailsOpen,
    setDetailsOpen,
    chooseDetails,
    onMenuOpenChangeComplete,
  } = useMenuDetails();

  const isAudio = isAudioFileName(asset.name);
  const overlayOpen = menuOpen || detailsOpen || downloadOpen;

  const onOverlayOpenChangeRef = useLatestRef(onOverlayOpenChange);
  const prevOverlayOpenRef = useRef(false);
  useEffect(() => {
    if (prevOverlayOpenRef.current === overlayOpen) return;
    prevOverlayOpenRef.current = overlayOpen;
    onOverlayOpenChangeRef.current?.(overlayOpen);
  }, [overlayOpen, onOverlayOpenChangeRef]);

  const handleMenuOpenChange = (open: boolean) => {
    setMenuOpen(open);
    onMenuOpenChange?.(open);
  };

  return (
    <>
      <DropdownMenu
        open={menuOpen}
        onOpenChange={handleMenuOpenChange}
        onOpenChangeComplete={onMenuOpenChangeComplete}
      >
        <div
          className={cn("group/play flex items-center", playClassName)}
          data-active={menuOpen || detailsOpen || undefined}
        >
          {isAudio && (
            <IconButton
              variant="play"
              aria-label={`Play ${asset.name}`}
              onClick={() => playNow(playable)}
            >
              <PlayFilled />
            </IconButton>
          )}
          <AssetProvenancePopover
            asset={asset}
            open={detailsOpen}
            onOpenChange={setDetailsOpen}
          >
            <DropdownMenuTrigger asChild>
              <IconButton
                aria-label={`Options for ${asset.name}`}
                disabled={triggerDisabled}
              >
                <DotsVertical />
              </IconButton>
            </DropdownMenuTrigger>
          </AssetProvenancePopover>
        </div>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => setDownloadOpen(true)}>
            <DownloadIcon />
            Download
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={chooseDetails}>
            <InfoCircle />
            Details
          </DropdownMenuItem>
          {isAudio && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => playNow(playable)}>
                Play
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => playNext(playable)}>
                Play next
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => enqueue(playable)}>
                Add to queue
              </DropdownMenuItem>
              {audioExtraItems}
            </>
          )}
          {(detachItem || destructiveItem) && (
            <>
              <DropdownMenuSeparator />
              {detachItem}
              {destructiveItem}
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <DownloadAssetDialog
        assetId={asset.id}
        assetPath={asset.assetPath}
        fileName={asset.name}
        allowConvert={isAudio}
        open={downloadOpen}
        onOpenChange={setDownloadOpen}
      />
    </>
  );
}
