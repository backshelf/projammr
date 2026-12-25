"use client";

import { attachAssetTo } from "@/actions/assets";
import {
  TILE,
  TILE_KIND,
  TILE_NAME,
} from "@/components/attachments/AppAttachment";
import { useProject, useProjectRole } from "@/hooks/use-project-role";
import { storageLimitFailure, storageLimitMessage } from "@/lib/storage-limit";
import { attachmentStateFor } from "@/components/uploads/attachment-state";
import { AttachTo, dropPromptFor } from "@/components/uploads/drop-prompt";
import { useTrackedJob } from "@/components/uploads/use-tracked-job";
import { uploadAsset } from "@/components/uploads/upload-client";
import {
  type TransferStatus,
  uploadRowPhase,
  uploadRowShouldClose,
  uploadRowText,
} from "@/components/uploads/upload-row";
import { useUploadLimit } from "@/components/uploads/use-upload-limit";
import { useFormat } from "@workspace/ui/components/format-provider";
import { AlertCircle, Check, Loader, Upload } from "@backshelf/icons";
import type { ActionError } from "@workspace/api/api";
import { isActionError } from "@workspace/api/lib/action-result";
import { Button } from "@workspace/ui/components/button";
import { DropZone, dropZoneLabel } from "@workspace/ui/components/drop-zone";
import { Meter } from "@workspace/ui/components/table";
import { useCoarsePointer } from "@workspace/ui/hooks/use-coarse-pointer";
import { AnimatePresence, m, OPTICAL } from "@workspace/ui/lib/motion";
import { LABEL } from "@workspace/ui/lib/shell";
import { cn } from "@workspace/ui/lib/utils";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

type UploadedAsset = {
  id: number;
  name: string;
};

type UploadItem = {
  id: number;
  name: string;
  /** Retained until the row closes or is dismissed so transfer errors can retry without re-picking from disk. */
  file: File;
  /** Fraction sent, 0–1. */
  progress: number;
  status: TransferStatus;
  /** Retained once bytes finish uploading so attach/link retries do not re-upload bytes. */
  asset?: UploadedAsset;
  /** Specific failure reason rendered inline and announced to assistive tech. */
  error?: string;
  /** The background job to follow once the transfer completes, if
   *  `onUploaded` queued one. */
  jobId?: number;
  /** Increments on each retry so live-region announcements reflect retries explicitly. */
  attempt: number;
};

const attachingLabelFor = (attachTo?: AttachTo) =>
  attachTo ? `ATTACHING TO ${attachTo.toUpperCase()}` : "ATTACHING";

let nextUploadId = 1;

/**
 * Drop box for attachments. Each file is uploaded, then either handed to
 * `onUploaded`, attached to the parent entity (which refreshes the route
 * itself), or — with no parent to attach to — refreshed here so the new
 * file shows up. A row stays after the transfer completes: silent once it
 * is simply attached, or following whatever job `onUploaded` queued for it
 * until that job lingers out of the project's job map.
 */
export function FileUploader({
  attachTo,
  parentId,
  accept,
  prompt,
  onUploaded,
}: {
  attachTo?: AttachTo;
  parentId?: number;
  accept?: string;
  /** Overrides the drop prompt `attachTo` would choose. */
  prompt?: string;
  /** Returns the id of a job the caller queued for this asset, an explicit
   *  `ActionError` if post-upload attach/link failed, or `undefined` when
   *  there is nothing further to follow. */
  onUploaded?: (
    asset: UploadedAsset
  ) => Promise<number | ActionError | undefined>;
}) {
  const format = useFormat();
  const { id: projectId } = useProject();
  const canEdit = useProjectRole()?.can?.("editor") ?? false;
  const [uploads, setUploads] = useState<UploadItem[]>([]);
  const [statusMessage, setStatusMessage] = useState("");
  const maxBytes = useUploadLimit();
  const coarsePointer = useCoarsePointer();
  const router = useRouter();

  const patch = (id: number, changes: Partial<UploadItem>) =>
    setUploads((prev) =>
      prev.map((u) => (u.id === id ? { ...u, ...changes } : u))
    );
  // Stable across renders, so a row's own settle effect only fires once.
  const closeUpload = useCallback(
    (id: number) => setUploads((prev) => prev.filter((u) => u.id !== id)),
    []
  );

  if (!canEdit) return null;

  const runAttach = async (id: number, asset: UploadedAsset) => {
    if (onUploaded) {
      patch(id, { status: "attaching", progress: 1, error: undefined });
      let outcome: number | ActionError | undefined;
      try {
        outcome = await onUploaded(asset);
      } catch (err) {
        outcome = {
          error:
            err instanceof Error && err.message
              ? err.message
              : "Failed to attach file",
        };
      }
      if (isActionError(outcome)) {
        patch(id, { status: "error", progress: 1, error: outcome.error });
        return;
      }
      patch(id, {
        status: "completed",
        progress: 1,
        error: undefined,
        ...(outcome != null ? { jobId: outcome } : {}),
      });
      return;
    }

    if (attachTo && parentId) {
      patch(id, { status: "attaching", progress: 1, error: undefined });
      const attached = await attachAssetTo(asset.id, attachTo, parentId);
      if (isActionError(attached)) {
        patch(id, { status: "error", progress: 1, error: attached.error });
        toast.error(`Failed to attach: ${attached.error}`);
        return;
      }
      patch(id, { status: "completed", progress: 1, error: undefined });
      return;
    }

    patch(id, { status: "completed", progress: 1, error: undefined });
    router.refresh();
  };

  const runTransfer = async (id: number, file: File) => {
    const result = await uploadAsset(file, projectId, (fraction) =>
      patch(id, { progress: fraction })
    );

    if (isActionError(result)) {
      const limit = storageLimitFailure(result);
      const reason = limit ? storageLimitMessage(limit) : result.error;
      patch(id, { status: "error", progress: 0, error: reason });
      toast.error(
        limit ? reason : `Failed to upload ${file.name}: ${result.error}`
      );
      return;
    }

    const asset: UploadedAsset = { id: result.id, name: result.name };
    const hasPostAttach = Boolean(onUploaded || (attachTo && parentId));
    patch(id, {
      asset,
      progress: 1,
      error: undefined,
      ...(hasPostAttach ? { status: "attaching" } : {}),
    });

    await runAttach(id, asset);
  };

  const uploadFile = async (file: File) => {
    const id = nextUploadId++;
    setUploads((prev) => [
      ...prev,
      {
        id,
        name: file.name,
        file,
        progress: 0,
        status: "uploading",
        attempt: 0,
      },
    ]);

    await runTransfer(id, file);
  };

  const retryUpload = async (item: UploadItem) => {
    const nextAttempt = item.attempt + 1;
    if (item.asset) {
      patch(item.id, {
        status: "attaching",
        progress: 1,
        error: undefined,
        attempt: nextAttempt,
      });
      await runAttach(item.id, item.asset);
      return;
    }
    patch(item.id, {
      status: "uploading",
      progress: 0,
      error: undefined,
      attempt: nextAttempt,
    });
    await runTransfer(item.id, item.file);
  };

  const uploadAll = async (files: File[]) => {
    for (const file of files) await uploadFile(file);
  };

  const dropLabel = coarsePointer
    ? prompt
      ? prompt.replace(/^Drop\b/i, "Tap to add")
      : "Tap to attach files"
    : (prompt ?? dropPromptFor(attachTo));

  return (
    <DropZone
      onFiles={(files) => void uploadAll(files)}
      accept={accept}
      multiple
      className="p-6 text-center text-small"
    >
      <span className={cn(dropZoneLabel, !coarsePointer && "mb-1.5", "block")}>
        <Upload className="mr-1 inline size-4 align-[-2px]" />
        {dropLabel}
      </span>
      {!coarsePointer && "or click to browse"}
      {maxBytes != null && (
        <span className="mt-1.5 block text-micro text-ink-soft">
          Up to {format.bytes(maxBytes)} per file
        </span>
      )}
      <div role="status" aria-live="polite" className="sr-only">
        {statusMessage}
      </div>
      {uploads.length > 0 && (
        <div
          className="mt-3 flex flex-col gap-1.5"
          onClick={(e) => e.stopPropagation()}
        >
          <AnimatePresence initial={false}>
            {uploads.map((u) => (
              <m.div
                key={u.id}
                variants={OPTICAL}
                initial={"hidden"}
                animate={"shown"}
                exit={"leaving"}
              >
                <UploadRow
                  item={u}
                  attachTo={attachTo}
                  onSettled={closeUpload}
                  onRetry={retryUpload}
                  onDismiss={closeUpload}
                  onStatusChange={setStatusMessage}
                />
              </m.div>
            ))}
          </AnimatePresence>
        </div>
      )}
    </DropZone>
  );
}

/**
 * One upload's row, isolated so that following its job re-renders only this
 * row rather than the whole drop zone: `useTrackedJob` subscribes to the
 * project's job map, and every other upload sits still while one of them
 * ticks. Removes itself from the drop zone once a job it followed has
 * lingered out — a plain upload with nothing to follow stays, its finished
 * row its own silent confirmation.
 */
function UploadRow({
  item,
  attachTo,
  onSettled,
  onRetry,
  onDismiss,
  onStatusChange,
}: {
  item: UploadItem;
  attachTo?: AttachTo;
  onSettled: (id: number) => void;
  onRetry: (item: UploadItem) => void;
  onDismiss: (id: number) => void;
  onStatusChange: (message: string) => void;
}) {
  const { job, hasTrackedJob } = useTrackedJob(item.jobId);
  // The uploader's caption never reads a job's elapsed time, so a clock
  // frozen at mount reads exactly as well as a fresh one.
  const [now] = useState(() => Date.now());
  const phase = uploadRowPhase({
    status: item.status,
    jobId: item.jobId,
    job,
    hasTrackedJob,
  });
  const text = uploadRowText({
    phase,
    progress: item.progress,
    job,
    now,
    error: item.error,
    attachingLabel: attachingLabelFor(attachTo),
  });
  const shouldClose = uploadRowShouldClose({
    phase,
    jobId: item.jobId,
    hasTrackedJob,
  });
  // Gate announcements on phase and non-percentage caption transitions so rapid
  // progress ticks never flood assistive technologies.
  const announcement =
    phase === "uploading"
      ? item.attempt > 0
        ? `Retrying upload for ${item.name}`
        : `Uploading ${item.name}`
      : phase === "attaching"
        ? item.attempt > 0
          ? `Retrying attach for ${item.name}`
          : `Attaching ${item.name}`
        : phase === "following"
          ? `${item.name}: ${text.caption ?? "Processing…"}`
          : phase === "done"
            ? `Uploaded ${item.name}`
            : `${item.name}: ${text.caption ?? "Upload failed"}`;

  useEffect(() => {
    onStatusChange(announcement);
  }, [announcement, onStatusChange]);

  useEffect(() => {
    if (shouldClose) onSettled(item.id);
  }, [shouldClose, item.id, onSettled]);

  const state = attachmentStateFor(phase);
  const busy = state === "uploading" || state === "processing";
  const failed = state === "error";
  const canRetry = failed && item.status === "error";

  return (
    <div
      className={cn(TILE, "w-full items-center text-left")}
      data-state={state}
      aria-busy={busy || undefined}
    >
      <div className={cn(TILE_KIND, failed && "text-danger")}>
        {failed ? (
          <AlertCircle aria-hidden />
        ) : phase === "done" ? (
          <Check aria-hidden />
        ) : text.percent != null ? (
          <Meter
            value={text.percent}
            showValue={phase === "following"}
            aria-label={
              phase === "following"
                ? `Processing ${item.name}`
                : `Uploading ${item.name}`
            }
          />
        ) : (
          <Loader className="animate-spin" aria-hidden />
        )}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p className={cn(TILE_NAME, busy && "shimmer")}>{item.name}</p>
        {text.caption && (
          <p
            className={cn(
              "min-w-0 [overflow-wrap:anywhere]",
              failed ? "text-small text-danger" : cn(LABEL, "text-ink-soft")
            )}
          >
            {text.caption}
          </p>
        )}
        {text.stepLine && (
          <p
            className={cn(
              "min-w-0 text-micro [overflow-wrap:anywhere] text-ink-soft"
            )}
          >
            {text.stepLine}
          </p>
        )}
      </div>
      {failed && (
        <div
          className="flex shrink-0 items-center gap-1"
          onClick={(e) => e.stopPropagation()}
        >
          {canRetry && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="text-ink"
              onClick={(e) => {
                e.stopPropagation();
                onRetry(item);
              }}
            >
              Retry
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="text-ink-soft hover:text-ink"
            onClick={(e) => {
              e.stopPropagation();
              onDismiss(item.id);
            }}
          >
            Dismiss
          </Button>
        </div>
      )}
    </div>
  );
}
