"use client";

import { useVersionUploads } from "@/components/track-audio/version-uploads-context";
import { attachPlan } from "@/components/uploads/attach-plan";
import { type AttachTo, dropPromptFor } from "@/components/uploads/drop-prompt";
import {
  type UploadPlan,
  UploadRows,
  useUploadQueue,
} from "@/components/uploads/use-upload-queue";
import { useUploadLimit } from "@/components/uploads/use-upload-limit";
import { useProject, useProjectRole } from "@/hooks/use-project-role";
import { Upload } from "@backshelf/icons";
import { DropZone, dropZoneLabel } from "@workspace/ui/components/drop-zone";
import { useFormat } from "@workspace/ui/components/format-provider";
import { useCoarsePointer } from "@workspace/ui/hooks/use-coarse-pointer";
import { cn } from "@workspace/ui/lib/utils";
import { useRouter } from "next/navigation";

/**
 * Drop box for attachments. Each file is uploaded, then attached to the parent
 * entity (which refreshes the route itself) or, with no parent to attach to,
 * refreshed here so the new file shows up. A row stays after the transfer
 * completes, its own silent confirmation. On a track page an audio file is
 * asked about first, since it may be the next version rather than an
 * attachment.
 */
export function FileUploader({
  attachTo,
  parentId,
  onAttached,
}: {
  attachTo?: AttachTo;
  parentId?: number;
  onAttached?: () => void;
}) {
  const format = useFormat();
  const { id: projectId } = useProject();
  const canEdit = useProjectRole()?.can?.("editor") ?? false;
  const queue = useUploadQueue(projectId);
  const versions = useVersionUploads();
  const maxBytes = useUploadLimit();
  const coarsePointer = useCoarsePointer();
  const router = useRouter();

  if (!canEdit) return null;

  const plan: UploadPlan =
    attachTo && parentId
      ? attachPlan(attachTo, parentId, onAttached)
      : {
          finish: async () => {
            router.refresh();
            return undefined;
          },
        };
  const attach = (files: File[]) => void queue.upload(files, plan);

  return (
    <DropZone
      onFiles={(files) =>
        attachTo === "track" && versions
          ? versions.sortFiles(files, attach)
          : attach(files)
      }
      multiple
      className="p-6 text-center text-small"
    >
      <span className={cn(dropZoneLabel, !coarsePointer && "mb-1.5", "block")}>
        <Upload className="mr-1 inline size-4 align-[-2px]" />
        {coarsePointer ? "Tap to attach files" : dropPromptFor(attachTo)}
      </span>
      {!coarsePointer && "or click to browse"}
      {maxBytes != null && (
        <span className="mt-1.5 block text-micro text-ink-soft">
          Up to {format.bytes(maxBytes)} per file
        </span>
      )}
      <UploadRows queue={queue} className="mt-3" />
    </DropZone>
  );
}
