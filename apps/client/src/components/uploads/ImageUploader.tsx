"use client";

import {
  type ParentKind,
  removeImageFromParent,
  setImageOnParent,
} from "@/actions/images";
import { SHEET_ROW, SheetCancelRow } from "@/components/dock/BottomSheet";
import { AUDIO_PILL } from "@/components/track-audio/audio-ui";
import { storageLimitFailure, storageLimitMessage } from "@/lib/storage-limit";
import { uploadImage } from "@/components/uploads/upload-client";
import { useTrackedJob } from "@/components/uploads/use-tracked-job";
import { useUploadLimit } from "@/components/uploads/use-upload-limit";
import { uploadRowPhase, uploadRowText } from "@/components/uploads/upload-row";
import { useProject, useProjectRole } from "@/hooks/use-project-role";
import { imageUrl } from "@/lib/utils";
import { useFormat } from "@workspace/ui/components/format-provider";
import { Loader, Photo, Trash, Upload, X } from "@backshelf/icons";
import { isActionError } from "@workspace/api/lib/action-result";
import { IMAGE_ACCEPT } from "@workspace/api/lib/upload";
import { ConfirmDeleteDialog } from "@workspace/ui/components/confirm-delete-dialog";
import { DropZone, dropZoneLabel } from "@workspace/ui/components/drop-zone";
import {
  Sheet,
  SheetContent,
  SheetTitle,
} from "@workspace/ui/components/sheet";
import { useCoarsePointer } from "@workspace/ui/hooks/use-coarse-pointer";
import { useFileDrop } from "@workspace/ui/hooks/use-file-drop";
import { cn } from "@workspace/ui/lib/utils";
import Image from "next/image";
import type React from "react";
import { useState } from "react";
import { toast } from "sonner";

/** Touch action sheet for an existing sleeve or thumb cover, avoiding a tiny
 *  remove button overlapping the cover's own tap target. */
function CoverActionSheet({
  kind,
  open,
  onOpenChange,
  onReplace,
  onRemove,
}: {
  kind: ParentKind;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onReplace: () => void;
  onRemove: () => void;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="bottom"
        className="max-h-[80dvh] gap-0 overflow-y-auto py-2"
        showCloseButton={false}
        aria-describedby={undefined}
      >
        <SheetTitle className="sr-only">{`${kind} cover options`}</SheetTitle>
        <button
          type="button"
          className={SHEET_ROW}
          onClick={() => {
            onOpenChange(false);
            onReplace();
          }}
        >
          <Upload className="size-4 text-ink-soft" aria-hidden />
          Replace cover
        </button>
        <button
          type="button"
          className={cn(SHEET_ROW, "text-danger")}
          onClick={() => {
            onOpenChange(false);
            onRemove();
          }}
        >
          <Trash className="size-4" aria-hidden />
          Remove cover
        </button>
        <SheetCancelRow />
      </SheetContent>
    </Sheet>
  );
}

/**
 * The square cover slot. On a fine pointer it is the dashed drop box, empty
 * or holding the image, with Replace and Remove on hover and keyboard focus.
 * On a coarse pointer there is no drop target: an empty slot is one "Add
 * cover" pill, and a filled one is a plain framed image with a "Change" pill
 * and a 44px remove button, both always visible. The slot stays busy past
 * the byte transfer while it follows the resize job the upload queued, until
 * that job lingers out of the project's job map.
 */
export function ImageUploader({
  kind,
  parentId,
  currentImage,
  fallbackImage,
  variant = "card",
}: {
  kind: ParentKind;
  parentId: number;
  currentImage?: string | null;
  /** Inherited artwork path (e.g. a track showing its collection cover until overridden). */
  fallbackImage?: string | null;
  /** `"thumb"` renders a compact 48×48 tile for `RailIdentity`; `"sleeve"` renders a hero masthead cover sleeve. */
  variant?: "card" | "thumb" | "sleeve";
}) {
  const { id: projectId } = useProject();
  const canEdit = useProjectRole()?.can?.("editor") ?? false;
  const [progress, setProgress] = useState<number | null>(null);
  const [jobId, setJobId] = useState<number | undefined>(undefined);
  const [statusMessage, setStatusMessage] = useState("");
  const [actionsOpen, setActionsOpen] = useState(false);
  const [confirmRemoveOpen, setConfirmRemoveOpen] = useState(false);
  const coarsePointer = useCoarsePointer();
  const maxBytes = useUploadLimit();
  const format = useFormat();
  const formatsHint =
    maxBytes == null
      ? "JPG, PNG, GIF, WEBP"
      : `JPG, PNG, GIF, WEBP · max ${format.bytes(maxBytes)}`;

  const { job, hasTrackedJob } = useTrackedJob(jobId);
  // Neither branch below reads a job's elapsed time, so a clock frozen at
  // mount reads exactly as well as a fresh one.
  const [now] = useState(() => Date.now());
  const phase = uploadRowPhase({
    status: progress === null ? "completed" : "uploading",
    jobId,
    job,
    hasTrackedJob,
  });
  const uploading = phase === "uploading" || phase === "following";
  // The byte phase keeps its own percent; once following, the job's current
  // step names the wait instead.
  const jobCaption =
    phase === "following" || phase === "failed"
      ? uploadRowText({ phase, progress: 1, job, now }).caption
      : null;
  const label =
    phase === "following"
      ? jobCaption
      : `Uploading… ${Math.round((progress ?? 0) * 100)}%`;

  const jobStatusMessage =
    jobId == null
      ? null
      : phase === "following"
        ? (jobCaption ?? "Processing…")
        : phase === "done" && hasTrackedJob
          ? `Uploaded ${kind} image`
          : phase === "failed"
            ? (jobCaption ?? `Failed to upload ${kind} image`)
            : null;
  const liveStatus = jobStatusMessage ?? statusMessage;

  const handleUpload = async (file: File) => {
    setProgress(0);
    setJobId(undefined);
    setStatusMessage(`Uploading ${kind} image…`);
    try {
      // The upload only stores the image row; it never touches the parent's
      // `image` field, so the parent is pointed at it in a second call.
      const result = await uploadImage(file, projectId, setProgress);
      if (isActionError(result)) {
        const limit = storageLimitFailure(result);
        const message = limit
          ? storageLimitMessage(limit)
          : `Failed to upload image: ${result.error}`;
        setStatusMessage(message);
        toast.error(message);
        return;
      }

      const setResult = await setImageOnParent(result.id, kind, parentId);
      if (setResult && isActionError(setResult)) {
        const message = `Failed to set image: ${setResult.error}`;
        setStatusMessage(message);
        toast.error(message);
        return;
      }

      if (result.variantsJobId != null) {
        setJobId(result.variantsJobId);
      } else {
        setStatusMessage(`Uploaded ${kind} image`);
      }
    } finally {
      setProgress(null);
    }
  };

  const removeCover = async () => {
    const result = await removeImageFromParent(kind, parentId);
    if (result && isActionError(result)) {
      const message = `Failed to remove image: ${result.error}`;
      setStatusMessage(message);
      toast.error(message);
      return;
    }
    setStatusMessage(`Removed ${kind} image`);
  };

  const handleRemove = (event: React.MouseEvent) => {
    event.stopPropagation();
    void removeCover();
  };

  const { dragging, open, rootProps, inputProps } = useFileDrop({
    onFiles: ([file]) => file && void handleUpload(file),
    disabled: uploading,
  });

  const displayImage = currentImage ?? fallbackImage ?? null;
  const statusRegion = (
    <span role="status" aria-live="polite" className="sr-only">
      {liveStatus}
    </span>
  );

  if (variant === "sleeve") {
    const sleeveFrame = cn(
      "relative size-36 shrink-0 overflow-hidden rounded-md shadow-float phone:size-20",
      displayImage
        ? "bg-paper-sunk ring-1 ring-[color-mix(in_oklab,var(--ink)_14%,transparent)]"
        : "border border-dashed border-[color-mix(in_oklab,var(--ink)_26%,transparent)] bg-[color-mix(in_oklab,var(--paper)_28%,transparent)] backdrop-blur-xs",
      uploading && "shimmer-surface"
    );

    if (!canEdit) {
      if (!displayImage) return null;
      return (
        <div className={sleeveFrame}>
          <Image
            src={imageUrl(displayImage, 1024)}
            alt={`${kind} cover`}
            fill
            sizes="(max-width: 767px) 5rem, 9rem"
            style={{ objectFit: "cover" }}
            priority
          />
        </div>
      );
    }

    return (
      <div
        data-slot="masthead-cover-uploader"
        data-state={uploading ? "uploading" : undefined}
        data-drag={dragging || undefined}
        onDragOver={rootProps.onDragOver}
        onDragLeave={rootProps.onDragLeave}
        onDrop={rootProps.onDrop}
        className={cn(
          "group/art motion-ink",
          sleeveFrame,
          "hover:border-[color-mix(in_oklab,var(--art)_65%,var(--rule-strong))]",
          "data-[drag]:border-[color-mix(in_oklab,var(--art)_75%,var(--rule-strong))]"
        )}
      >
        <button
          type="button"
          onClick={
            coarsePointer && currentImage ? () => setActionsOpen(true) : open
          }
          disabled={uploading}
          title={
            currentImage
              ? coarsePointer
                ? `Manage ${kind} cover`
                : `Replace ${kind} cover`
              : `Upload ${kind} cover`
          }
          aria-label={
            uploading
              ? (label ?? `Uploading ${kind} image`)
              : currentImage
                ? coarsePointer
                  ? `Manage ${kind} cover`
                  : `Replace ${kind} cover`
                : `Upload ${kind} cover`
          }
          className="group/replace relative flex size-full cursor-pointer flex-col items-center justify-center gap-1.5 outline-none focus-visible:ring-2 focus-visible:ring-ring/40 disabled:cursor-default"
        >
          {displayImage ? (
            <Image
              src={imageUrl(displayImage, 1024)}
              alt={`${kind} cover`}
              fill
              sizes="(max-width: 767px) 5rem, 9rem"
              style={{ objectFit: "cover" }}
              priority
            />
          ) : (
            <>
              <Photo className="size-5 text-ink-soft/80" aria-hidden />
              <span className="px-1 text-center font-sub text-micro tracking-[0.08em] text-ink-soft/90 uppercase">
                Add cover
              </span>
            </>
          )}
          <span
            className={cn(
              "absolute inset-0 z-1 flex flex-col items-center justify-center gap-1 opacity-0 motion-reveal",
              "bg-[color-mix(in_oklab,var(--ink)_62%,transparent)] text-paper",
              "group-hover/art:opacity-100 group-focus-visible/replace:opacity-100 group-data-[drag]/art:opacity-100",
              uploading && "opacity-100"
            )}
          >
            {uploading ? (
              <Loader className="size-5 animate-spin" aria-hidden />
            ) : (
              <>
                <Upload className="size-4" aria-hidden />
                <span className="font-sub text-micro tracking-[0.08em] uppercase phone:hidden">
                  {currentImage ? "Replace" : "Upload"}
                </span>
              </>
            )}
          </span>
        </button>
        {!coarsePointer && currentImage && !uploading && (
          <button
            type="button"
            className={cn(
              "hit-target-24 absolute top-1.5 right-1.5 z-2 flex size-5 items-center justify-center rounded-sm",
              "bg-[color-mix(in_oklab,var(--ink)_68%,transparent)] text-paper opacity-0 motion-reveal",
              "outline-none hover:bg-ink focus-visible:ring-2 focus-visible:ring-ring/40",
              "group-focus-within/art:opacity-100 group-hover/art:opacity-100"
            )}
            onClick={handleRemove}
            aria-label={`Remove ${kind} cover`}
          >
            <X className="size-3" aria-hidden />
          </button>
        )}
        <input {...inputProps} accept={IMAGE_ACCEPT} />
        {statusRegion}
        {coarsePointer && currentImage && (
          <CoverActionSheet
            kind={kind}
            open={actionsOpen}
            onOpenChange={setActionsOpen}
            onReplace={open}
            onRemove={() => setConfirmRemoveOpen(true)}
          />
        )}
        <ConfirmDeleteDialog
          open={confirmRemoveOpen}
          onOpenChange={setConfirmRemoveOpen}
          title={`Remove ${kind} cover?`}
          description="The artwork will be unlinked from this page."
          confirmLabel="Remove"
          onConfirm={removeCover}
        />
      </div>
    );
  }

  if (variant === "thumb") {
    const thumbSurface = cn(
      "relative size-12 shrink-0 overflow-hidden rounded-md border border-rule bg-paper-sunk bg-[image:var(--art-image)] bg-cover bg-center",
      uploading && "shimmer-surface"
    );

    if (!canEdit) {
      return (
        <div className={thumbSurface} aria-hidden={!currentImage}>
          {currentImage && (
            <Image
              src={imageUrl(currentImage, 256)}
              alt={`${kind} cover`}
              fill
              sizes="3rem"
              style={{ objectFit: "cover" }}
            />
          )}
        </div>
      );
    }

    return (
      <div
        data-slot="rail-cover-uploader"
        data-state={uploading ? "uploading" : undefined}
        data-drag={dragging || undefined}
        onDragOver={rootProps.onDragOver}
        onDragLeave={rootProps.onDragLeave}
        onDrop={rootProps.onDrop}
        className={cn(
          "group/art relative size-12 shrink-0 rounded-md border bg-paper-sunk bg-[image:var(--art-image)] bg-cover bg-center motion-ink",
          currentImage ? "border-rule" : "border-dashed border-rule-strong",
          "hover:border-[color-mix(in_oklab,var(--art)_55%,var(--rule-strong))]",
          "data-[drag]:border-[color-mix(in_oklab,var(--art)_55%,var(--rule-strong))]",
          "data-[state=uploading]:shimmer-surface"
        )}
      >
        <button
          type="button"
          onClick={
            coarsePointer && currentImage ? () => setActionsOpen(true) : open
          }
          disabled={uploading}
          title={
            currentImage
              ? coarsePointer
                ? `Manage ${kind} cover`
                : `Replace ${kind} cover`
              : `Upload ${kind} cover`
          }
          aria-label={
            uploading
              ? (label ?? `Uploading ${kind} image`)
              : currentImage
                ? coarsePointer
                  ? `Manage ${kind} cover`
                  : `Replace ${kind} cover`
                : `Upload ${kind} cover`
          }
          className="group/replace relative flex size-full cursor-pointer items-center justify-center overflow-hidden rounded-[calc(var(--radius-md)-1px)] outline-none focus-visible:ring-2 focus-visible:ring-ring/30 disabled:cursor-default"
        >
          {currentImage ? (
            <Image
              src={imageUrl(currentImage, 256)}
              alt={`${kind} cover`}
              fill
              sizes="3rem"
              style={{ objectFit: "cover" }}
            />
          ) : (
            <Photo className="size-4 text-ink-soft/75" aria-hidden />
          )}
          <span
            className={cn(
              "absolute inset-0 z-1 flex items-center justify-center opacity-0 motion-reveal",
              "bg-[color-mix(in_oklab,var(--ink)_58%,transparent)] text-paper",
              "group-hover/art:opacity-100 group-focus-visible/replace:opacity-100 group-data-[drag]/art:opacity-100",
              uploading && "opacity-100"
            )}
          >
            {uploading ? (
              <Loader className="size-4 animate-spin" aria-hidden />
            ) : (
              <Upload className="size-4" aria-hidden />
            )}
          </span>
        </button>
        {!coarsePointer && currentImage && !uploading && (
          <button
            type="button"
            className={cn(
              "hit-target-24 absolute top-0.5 right-0.5 z-2 flex size-4 items-center justify-center rounded-sm",
              "bg-[color-mix(in_oklab,var(--ink)_65%,transparent)] text-paper opacity-0 motion-reveal",
              "outline-none hover:bg-ink focus-visible:ring-2 focus-visible:ring-ring/30",
              "group-focus-within/art:opacity-100 group-hover/art:opacity-100"
            )}
            onClick={handleRemove}
            aria-label={`Remove ${kind} cover`}
          >
            <X className="size-2.5" aria-hidden />
          </button>
        )}
        <input {...inputProps} accept={IMAGE_ACCEPT} />
        {statusRegion}
        {coarsePointer && currentImage && (
          <CoverActionSheet
            kind={kind}
            open={actionsOpen}
            onOpenChange={setActionsOpen}
            onReplace={open}
            onRemove={() => setConfirmRemoveOpen(true)}
          />
        )}
        <ConfirmDeleteDialog
          open={confirmRemoveOpen}
          onOpenChange={setConfirmRemoveOpen}
          title={`Remove ${kind} cover?`}
          description="The artwork will be unlinked from this page."
          confirmLabel="Remove"
          onConfirm={removeCover}
        />
      </div>
    );
  }

  if (!canEdit) {
    if (!currentImage) return null;
    return (
      <div className="relative aspect-square w-full max-w-56 overflow-hidden rounded-lg">
        <Image
          src={imageUrl(currentImage, 1024)}
          alt={`${kind} image`}
          fill
          sizes="14rem"
          style={{ objectFit: "cover" }}
          priority
        />
      </div>
    );
  }

  if (coarsePointer && currentImage) {
    return (
      <div
        className="flex flex-col items-center gap-2"
        data-state={uploading ? "uploading" : undefined}
      >
        <div
          className={cn(
            "relative aspect-square w-full max-w-56 overflow-hidden rounded-lg",
            "data-[state=uploading]:shimmer-surface"
          )}
          data-state={uploading ? "uploading" : undefined}
        >
          <Image
            src={imageUrl(currentImage, 1024)}
            alt={`${kind} image`}
            fill
            sizes="14rem"
            style={{ objectFit: "cover" }}
            priority
          />
          {uploading && (
            <div className="absolute inset-0 z-1 flex items-center justify-center bg-[color-mix(in_oklab,var(--ink)_55%,transparent)] text-paper">
              <Loader className="size-5 animate-spin" aria-hidden />
            </div>
          )}
          {!uploading && (
            <button
              type="button"
              className={cn(
                "absolute top-1.5 right-1.5 z-2 flex size-11 items-center justify-center rounded-full",
                "bg-[color-mix(in_oklab,var(--ink)_45%,transparent)] text-paper",
                "outline-none focus-visible:ring-2 focus-visible:ring-ring/30"
              )}
              onClick={(event) => {
                event.stopPropagation();
                setConfirmRemoveOpen(true);
              }}
              aria-label="Remove image"
            >
              <X className="size-4" />
            </button>
          )}
        </div>
        {!uploading && (
          <button type="button" className={AUDIO_PILL} onClick={open}>
            Change
          </button>
        )}
        <input {...inputProps} accept={IMAGE_ACCEPT} />
        {statusRegion}
        <ConfirmDeleteDialog
          open={confirmRemoveOpen}
          onOpenChange={setConfirmRemoveOpen}
          title={`Remove ${kind} cover?`}
          description="The artwork will be unlinked from this page."
          confirmLabel="Remove"
          onConfirm={removeCover}
        />
      </div>
    );
  }

  if (coarsePointer) {
    return (
      <div className="flex flex-col items-center gap-2">
        <button
          type="button"
          className={AUDIO_PILL}
          onClick={open}
          disabled={uploading}
        >
          {uploading ? (
            <>
              <Loader className="size-3.5 animate-spin" />
              {label}
            </>
          ) : (
            "Add cover"
          )}
        </button>
        {!uploading && (
          <span className="text-micro text-ink-soft">{formatsHint}</span>
        )}
        <input {...inputProps} accept={IMAGE_ACCEPT} />
        {statusRegion}
      </div>
    );
  }

  if (currentImage) {
    return (
      <div
        data-state={uploading ? "uploading" : undefined}
        data-drag={dragging || undefined}
        onDragOver={rootProps.onDragOver}
        onDragLeave={rootProps.onDragLeave}
        onDrop={rootProps.onDrop}
        className={cn(
          "group/art relative aspect-square w-full max-w-56 overflow-hidden rounded-lg border border-dashed border-rule-strong text-ink-soft motion-ink",
          "hover:border-[color-mix(in_oklab,var(--art)_55%,var(--rule-strong))]",
          "data-[drag]:border-[color-mix(in_oklab,var(--art)_55%,var(--rule-strong))]",
          "data-[state=uploading]:shimmer-surface"
        )}
      >
        <button
          type="button"
          onClick={open}
          disabled={uploading}
          aria-label={
            uploading
              ? (label ?? `Uploading ${kind} image`)
              : `Replace ${kind} image`
          }
          className="group/replace relative block size-full cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-ring/30 disabled:cursor-default"
        >
          <Image
            src={imageUrl(currentImage, 1024)}
            alt={`${kind} image`}
            fill
            sizes="14rem"
            style={{ objectFit: "cover" }}
            priority
          />
          <span
            className={cn(
              "absolute inset-0 z-1 flex items-center justify-center opacity-0 motion-reveal",
              "bg-[color-mix(in_oklab,var(--ink)_55%,transparent)] text-paper",
              "font-sub text-small tracking-[0.1em] uppercase",
              "group-hover/art:opacity-100 group-focus-visible/replace:opacity-100 group-data-[drag]/art:opacity-100",
              uploading && "opacity-100"
            )}
          >
            {uploading ? (
              <Loader className="size-5 animate-spin" />
            ) : (
              <span>Replace</span>
            )}
          </span>
        </button>
        {!uploading && (
          <button
            type="button"
            className={cn(
              "absolute top-1.5 right-1.5 z-2 flex size-6 items-center justify-center rounded-full",
              "bg-[color-mix(in_oklab,var(--ink)_45%,transparent)] text-paper opacity-0 motion-reveal",
              "hover:bg-[color-mix(in_oklab,var(--ink)_65%,transparent)]",
              "outline-none focus-visible:ring-2 focus-visible:ring-ring/30",
              "group-focus-within/art:opacity-100 group-hover/art:opacity-100"
            )}
            onClick={handleRemove}
            aria-label="Remove image"
          >
            <X className="size-3.5" aria-hidden />
          </button>
        )}
        <input {...inputProps} accept={IMAGE_ACCEPT} />
        {statusRegion}
      </div>
    );
  }

  return (
    <DropZone
      onFiles={([file]) => file && void handleUpload(file)}
      accept={IMAGE_ACCEPT}
      disabled={uploading}
      data-state={uploading ? "uploading" : undefined}
      className={cn(
        "group/art relative flex aspect-square w-full max-w-56 flex-col items-center justify-center gap-2 overflow-hidden p-4 text-center",
        "data-[state=uploading]:shimmer-surface"
      )}
    >
      {statusRegion}
      {uploading ? (
        <>
          <Loader className="size-5 animate-spin" aria-hidden />
          <span className={dropZoneLabel}>{label}</span>
        </>
      ) : (
        <>
          <Photo className="size-5" />
          <span className={dropZoneLabel}>Drop an image</span>
          <span className="text-micro text-ink-soft">{formatsHint}</span>
        </>
      )}
    </DropZone>
  );
}
