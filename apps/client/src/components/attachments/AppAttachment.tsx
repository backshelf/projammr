"use client";
import { attachAssetTo, deleteAsset, detachAssetFrom } from "@/actions/assets";
import { linkTrackAudios } from "@/actions/track-audios";
import {
  ATTACHED_KIND,
  useOtherUses,
} from "@/components/attachments/asset-uses";
import { AssetActionsMenu } from "@/components/attachments/AssetActionsMenu";
import {
  AssetProvenanceNote,
  provenanceLine,
} from "@/components/attachments/AssetProvenance";
import { ProvenanceGlyph } from "@/components/attachments/ProvenanceGlyph";
import { VersionBadge } from "@workspace/ui/components/version-badge";
import { useDeleteGate } from "@/hooks/use-delete-gate";
import { useProjectRole } from "@/hooks/use-project-role";
import { toastActionResult } from "@/lib/action-toast";
import { useFeedbackPolicy } from "@/lib/policies/provider";
import { imageUrl } from "@/lib/utils";
import { useFormat } from "@workspace/ui/components/format-provider";
import { File, Music, MusicPlus, Trash, X } from "@backshelf/icons";
import type { AttachedAsset } from "@workspace/api/api";
import { isActionError } from "@workspace/api/lib/action-result";
import { isAudioFileName } from "@workspace/api/lib/upload";
import { DropdownMenuItem } from "@workspace/ui/components/dropdown-menu";
import { ConfirmDeleteDialog } from "@workspace/ui/components/confirm-delete-dialog";
import { FingerprintMark } from "@workspace/ui/components/fingerprint-mark";
import { LABEL } from "@workspace/ui/lib/shell";
import { cn } from "@workspace/ui/lib/utils";
import Image from "next/image";
import { type FocusEvent, useState } from "react";
import { toast } from "sonner";

const IMAGE_EXTENSION = /\.(?:png|jpe?g|webp|gif|avif)$/i;

/** A file on the spine: a hairline under it rather than a card around it. */
export const TILE =
  "group/row flex h-full items-start gap-3 border-b border-rule py-3";
/** The leading kind slot: an image's thumbnail, or a bare glyph for audio and other files. */
export const TILE_KIND =
  "flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-sm text-ink-soft [&_svg]:size-5";
/** The file name wraps rather than truncating; it is how two bounces are told apart. */
export const TILE_NAME = "text-small text-ink [overflow-wrap:anywhere]";

/**
 * One attached file: its kind, name, where it came from, its fingerprint mark
 * and size, with playback and a menu of what can be done with it. Hovering or
 * focusing the tile shows the provenance note; Details in the menu opens the
 * same facts in a popover, which is the path on touch and for anything to act
 * on.
 */
export const AppAttachment = ({
  asset,
  attachTo,
  parentId,
  trackId,
  version,
  onChange,
}: {
  asset: AttachedAsset;
  attachTo: "project" | "collection" | "track" | "session";
  parentId: number;
  trackId?: number | null;
  /** The version of the track this file is, when it is one. */
  version?: number;
  /** Told once the file is removed or deleted, or a removal is undone. */
  onChange?: () => void;
}) => {
  const canEdit = useProjectRole()?.can("editor") ?? false;
  const { undoWindowMs } = useFeedbackPolicy();
  const format = useFormat();
  const [deleting, setDeleting] = useState(false);
  const [detaching, setDetaching] = useState(false);
  const [addingAudio, setAddingAudio] = useState(false);
  const [overlayOpen, setOverlayOpen] = useState(false);
  const [noteAnchor, setNoteAnchor] = useState<HTMLElement | null>(null);
  // Set once the menu has opened or Escape was pressed, so focus coming back
  // to the tile from an overlay does not bring the note back with it; cleared
  // when the pointer or focus leaves the tile.
  const [noteQuiet, setNoteQuiet] = useState(false);

  const place = ATTACHED_KIND[attachTo];
  const isAudio = isAudioFileName(asset.name);
  const isImage = IMAGE_EXTENSION.test(asset.name);
  const playable = [{ asset, ownerType: attachTo, ownerId: parentId }];
  const busy = deleting || detaching || addingAudio;
  const note = noteQuiet || overlayOpen || deleting ? null : noteAnchor;

  const audioTrackId =
    attachTo === "track" ? parentId : attachTo === "session" ? trackId : null;

  const handleAddAsTrackAudio = async () => {
    if (audioTrackId == null) return;
    setAddingAudio(true);
    try {
      const result = await linkTrackAudios(audioTrackId, [asset.id]);
      if (isActionError(result)) {
        toast.error(result.error);
        return;
      }
      const added = result.audios.find((audio) => audio.assetId === asset.id);
      toast.success(
        added ? `Added as v${added.version}` : "Added as a version"
      );
    } finally {
      setAddingAudio(false);
    }
  };

  const handleDetach = async () => {
    setDetaching(true);
    const result = await detachAssetFrom(asset.id, attachTo, parentId);
    if (isActionError(result)) {
      toast.error(result.error);
      setDetaching(false);
      return;
    }
    toastActionResult(
      {
        ok: true,
        message: `Removed ${asset.name} from the ${place}`,
        undo: async () => {
          const restored = await attachAssetTo(asset.id, attachTo, parentId);
          if (isActionError(restored)) {
            return { ok: false, message: restored.error };
          }
          onChange?.();
          return { ok: true, message: `Put ${asset.name} back` };
        },
      },
      undoWindowMs
    );
    onChange?.();
  };

  const handleDelete = async () => {
    setDeleting(true);
    const result = await deleteAsset(asset.id);
    if (isActionError(result)) {
      toast.error(result.error);
      setDeleting(false);
      return;
    }
    onChange?.();
  };
  const deletion = useDeleteGate("attachment", handleDelete);
  const otherUses = useOtherUses(asset.id, deletion.dialog.open, [
    { kind: attachTo, id: parentId },
    // The confirm says which version of this track the file is.
    ...(version !== undefined && trackId != null
      ? [{ kind: "track" as const, id: trackId }]
      : []),
  ]);

  const handleMenuOpenChange = (open: boolean) => {
    if (open) setNoteQuiet(true);
  };

  const leaveNote = () => {
    setNoteAnchor(null);
    setNoteQuiet(false);
  };

  // Focus inside the menu, the popover or a dialog reaches these handlers
  // through React's portals too; only the tile's own DOM counts as the tile.
  const handleFocus = (event: FocusEvent<HTMLDivElement>) => {
    if (event.currentTarget.contains(event.target)) {
      setNoteAnchor(event.currentTarget);
    }
  };

  const handleBlur = (event: FocusEvent<HTMLDivElement>) => {
    if (overlayOpen || event.currentTarget.contains(event.relatedTarget)) {
      return;
    }
    leaveNote();
  };

  return (
    <div
      className={TILE}
      data-state={busy ? "processing" : "done"}
      aria-busy={busy || undefined}
      onPointerEnter={(event) => setNoteAnchor(event.currentTarget)}
      onPointerLeave={leaveNote}
      onFocus={handleFocus}
      onBlur={handleBlur}
      onKeyDown={(event) => {
        if (event.key === "Escape") setNoteQuiet(true);
      }}
    >
      <div className={TILE_KIND}>
        {isImage ? (
          <Image
            src={imageUrl(asset.assetPath, 256)}
            alt=""
            width={40}
            height={40}
            className="size-full object-cover"
          />
        ) : isAudio ? (
          <Music aria-hidden />
        ) : (
          <File aria-hidden />
        )}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <p className={cn(TILE_NAME, busy && "shimmer")}>
          {version !== undefined && (
            <>
              <VersionBadge version={version} />{" "}
            </>
          )}
          {asset.name}
        </p>
        <div className="flex items-center gap-2">
          <ProvenanceGlyph asset={asset} />
          <p
            className={cn(
              LABEL,
              "min-w-0 [overflow-wrap:anywhere] text-ink-soft"
            )}
          >
            {provenanceLine(asset)}
          </p>
        </div>
        <div className="flex items-center gap-2 text-micro text-ink-soft tabular-nums">
          <FingerprintMark
            fingerprint={asset.fingerprint}
            className="text-ink-faint"
          />
          <span className="whitespace-nowrap">{format.bytes(asset.size)}</span>
        </div>
      </div>
      <AssetActionsMenu
        asset={asset}
        playable={playable}
        triggerDisabled={deleting || detaching}
        onMenuOpenChange={handleMenuOpenChange}
        onOverlayOpenChange={setOverlayOpen}
        audioExtraItems={
          canEdit && audioTrackId != null && version === undefined ? (
            <DropdownMenuItem
              disabled={addingAudio}
              onSelect={handleAddAsTrackAudio}
            >
              <MusicPlus />
              Add as version
            </DropdownMenuItem>
          ) : null
        }
        detachItem={
          canEdit ? (
            <DropdownMenuItem disabled={busy} onSelect={handleDetach}>
              <X />
              Remove from {place}
            </DropdownMenuItem>
          ) : null
        }
        destructiveItem={
          canEdit ? (
            <DropdownMenuItem
              variant="destructive"
              disabled={deleting}
              onSelect={() => deletion.request()}
            >
              <Trash />
              Delete
            </DropdownMenuItem>
          ) : null
        }
      />
      <AssetProvenanceNote asset={asset} anchor={note} />
      {canEdit && (
        <ConfirmDeleteDialog
          {...deletion.dialog}
          title={`Delete ${asset.name}?`}
          description={
            version === undefined
              ? `${otherUses} If it is a version of a track, the version goes too, with its comments.`
              : `This is v${version} of the track. The version goes too, with its comments. ${otherUses}`
          }
          confirmLabel="Delete file"
        />
      )}
    </div>
  );
};
