"use client";

import {
  TILE,
  TILE_KIND,
  TILE_NAME,
} from "@/components/attachments/AppAttachment";
import { attachmentStateFor } from "@/components/uploads/attachment-state";
import { uploadAsset } from "@/components/uploads/upload-client";
import {
  type TransferStatus,
  uploadRowPhase,
  uploadRowShouldClose,
  uploadRowText,
} from "@/components/uploads/upload-row";
import { useTrackedJob } from "@/components/uploads/use-tracked-job";
import { storageLimitFailure, storageLimitMessage } from "@/lib/storage-limit";
import { AlertCircle, Check, Loader } from "@backshelf/icons";
import type { ActionError } from "@workspace/api/api";
import { isActionError } from "@workspace/api/lib/action-result";
import { Button } from "@workspace/ui/components/button";
import { Meter } from "@workspace/ui/components/table";
import { AnimatePresence, m, OPTICAL } from "@workspace/ui/lib/motion";
import { LABEL } from "@workspace/ui/lib/shell";
import { cn } from "@workspace/ui/lib/utils";
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

export type UploadedAsset = {
  id: number;
  name: string;
};

/** What happens to a file once its bytes are up. */
export type UploadPlan = {
  /**
   * Puts the uploaded file where it belongs: an attachment, a version. Answers
   * the id of a job queued for it, an `ActionError` when it failed (the row
   * then offers a retry that keeps the uploaded bytes), or `undefined` when
   * there is nothing further to follow.
   */
  finish?: (asset: UploadedAsset) => Promise<number | ActionError | undefined>;
  /** The row's caption while `finish` runs. */
  finishingLabel?: string;
  /** The row goes once the file is in place and no job is left to follow. */
  leaves?: boolean;
};

export type UploadItem = {
  id: number;
  name: string;
  /** Retained until the row closes or is dismissed so transfer errors can retry without re-picking from disk. */
  file: File;
  plan: UploadPlan;
  /** Fraction sent, 0–1. */
  progress: number;
  status: TransferStatus;
  /** Retained once bytes finish uploading so attach/link retries do not re-upload bytes. */
  asset?: UploadedAsset;
  /** Specific failure reason rendered inline and announced to assistive tech. */
  error?: string;
  /** The background job to follow once the transfer completes, if
   *  `finish` queued one. */
  jobId?: number;
  /** Increments on each retry so live-region announcements reflect retries explicitly. */
  attempt: number;
};

let nextUploadId = 1;

/**
 * The files being uploaded to a project and what each still has to do. Files
 * handed over together go up one after another, in the order given.
 */
export function useUploadQueue(projectId: number) {
  const [uploads, setUploads] = useState<UploadItem[]>([]);

  const patch = useCallback(
    (id: number, changes: Partial<UploadItem>) =>
      setUploads((prev) =>
        prev.map((u) => (u.id === id ? { ...u, ...changes } : u))
      ),
    []
  );
  // Stable across renders, so a row's own settle effect only fires once.
  const dismiss = useCallback(
    (id: number) => setUploads((prev) => prev.filter((u) => u.id !== id)),
    []
  );

  const runFinish = useCallback(
    async (id: number, asset: UploadedAsset, plan: UploadPlan) => {
      let jobId: number | undefined;
      if (plan.finish) {
        patch(id, { status: "attaching", progress: 1, error: undefined });
        let outcome: number | ActionError | undefined;
        try {
          outcome = await plan.finish(asset);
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
        jobId = outcome;
      }
      if (plan.leaves && jobId === undefined) {
        dismiss(id);
        return;
      }
      patch(id, {
        status: "completed",
        progress: 1,
        error: undefined,
        ...(jobId !== undefined ? { jobId } : {}),
      });
    },
    [patch, dismiss]
  );

  const runTransfer = useCallback(
    async (id: number, file: File, plan: UploadPlan) => {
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
      patch(id, {
        asset,
        progress: 1,
        error: undefined,
        ...(plan.finish ? { status: "attaching" } : {}),
      });
      await runFinish(id, asset, plan);
    },
    [projectId, patch, runFinish]
  );

  const upload = useCallback(
    async (files: readonly File[], plan: UploadPlan) => {
      for (const file of files) {
        const id = nextUploadId++;
        setUploads((prev) => [
          ...prev,
          {
            id,
            name: file.name,
            file,
            plan,
            progress: 0,
            status: "uploading",
            attempt: 0,
          },
        ]);
        await runTransfer(id, file, plan);
      }
    },
    [runTransfer]
  );

  const retry = useCallback(
    async (item: UploadItem) => {
      const attempt = item.attempt + 1;
      if (item.asset) {
        patch(item.id, {
          status: "attaching",
          progress: 1,
          error: undefined,
          attempt,
        });
        await runFinish(item.id, item.asset, item.plan);
        return;
      }
      patch(item.id, {
        status: "uploading",
        progress: 0,
        error: undefined,
        attempt,
      });
      await runTransfer(item.id, item.file, item.plan);
    },
    [patch, runFinish, runTransfer]
  );

  return useMemo(
    () => ({ uploads, upload, retry, dismiss }),
    [uploads, upload, retry, dismiss]
  );
}

type UploadQueue = ReturnType<typeof useUploadQueue>;

/**
 * A queue's rows, with the one live region that speaks for them. Keep it
 * mounted while files go up: a row that is remounted loses track of the job it
 * was following.
 */
export function UploadRows({
  queue: { uploads, retry, dismiss },
  className,
}: {
  queue: UploadQueue;
  className?: string;
}) {
  const [statusMessage, setStatusMessage] = useState("");
  return (
    <>
      <div role="status" aria-live="polite" className="sr-only">
        {statusMessage}
      </div>
      {uploads.length > 0 && (
        <div
          className={cn("flex flex-col gap-1.5", className)}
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
                  onSettled={dismiss}
                  onRetry={retry}
                  onDismiss={dismiss}
                  onStatusChange={setStatusMessage}
                />
              </m.div>
            ))}
          </AnimatePresence>
        </div>
      )}
    </>
  );
}

/**
 * One upload's row, isolated so that following its job re-renders only this
 * row rather than the whole list: `useTrackedJob` subscribes to the
 * project's job map, and every other upload sits still while one of them
 * ticks. Removes itself from the list once a job it followed has
 * lingered out — a plain upload with nothing to follow stays, its finished
 * row its own silent confirmation, unless its plan says it leaves.
 */
function UploadRow({
  item,
  onSettled,
  onRetry,
  onDismiss,
  onStatusChange,
}: {
  item: UploadItem;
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
    attachingLabel: item.plan.finishingLabel,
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
