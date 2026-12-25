"use client";

import { uploadImage } from "@/components/uploads/upload-client";
import { storageLimitFailure, storageLimitMessage } from "@/lib/storage-limit";
import { mediaProxyUrl } from "@/lib/utils";
import { Loader, Pencil, Trash, User as UserIcon } from "@backshelf/icons";
import { isActionError } from "@workspace/api/lib/action-result";
import { authClient } from "@workspace/api/lib/auth-client";
import { IMAGE_ACCEPT } from "@workspace/api/lib/upload";
import {
  Avatar,
  AvatarFallback,
  AvatarImage,
} from "@workspace/ui/components/avatar";
import { Button } from "@workspace/ui/components/button";
import { useFileDrop } from "@workspace/ui/hooks/use-file-drop";
import { cn } from "@workspace/ui/lib/utils";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { toast } from "sonner";

/** The account's photo, and what replaces or removes it. */
export function AvatarUploader({
  currentImage,
}: {
  currentImage?: string | null;
}) {
  const router = useRouter();
  const [uploading, setUploading] = useState(false);
  const [removing, setRemoving] = useState(false);
  const removingRef = useRef(false);
  const busy = uploading || removing;

  const handleUpload = async (file: File) => {
    setUploading(true);
    try {
      const result = await uploadImage(file);
      if (isActionError(result)) {
        const limit = storageLimitFailure(result);
        toast.error(
          limit
            ? storageLimitMessage(limit)
            : `Failed to upload image: ${result.error}`
        );
        return;
      }

      // The API returns the stored key; the profile stores the public path the
      // media proxy serves it from.
      const imageUrl = mediaProxyUrl(result.assetPath);
      const { data, error } = await authClient.updateUser({ image: imageUrl });

      if (error || !data?.status) {
        toast.error(error?.message ?? "Failed to update profile image");
        return;
      }
      toast.success("Profile image updated");
      router.refresh();
    } finally {
      setUploading(false);
    }
  };

  const handleRemove = async () => {
    if (removingRef.current || uploading) return;
    const previousImage = currentImage ?? null;
    removingRef.current = true;
    setRemoving(true);
    try {
      const { data, error } = await authClient.updateUser({ image: null });
      if (error || !data?.status) {
        toast.error(error?.message ?? "Failed to remove profile image");
        return;
      }
      toast.success("Profile image removed", {
        action: previousImage
          ? {
              label: "Undo",
              onClick: () => {
                void authClient
                  .updateUser({ image: previousImage })
                  .then(({ data: restored, error: restoreError }) => {
                    if (restoreError || !restored?.status) {
                      toast.error(
                        restoreError?.message ??
                          "Failed to restore profile image"
                      );
                      return;
                    }
                    toast.success("Profile image restored");
                    router.refresh();
                  })
                  .catch(() => {
                    toast.error("Failed to restore profile image");
                  });
              },
            }
          : undefined,
      });
      router.refresh();
    } catch {
      toast.error("Failed to remove profile image");
    } finally {
      removingRef.current = false;
      setRemoving(false);
    }
  };

  const { rootProps, inputProps, open } = useFileDrop({
    onFiles: ([file]) => file && void handleUpload(file),
    accept: IMAGE_ACCEPT,
    disabled: busy,
  });

  const displayUrl = mediaProxyUrl(currentImage) || undefined;

  return (
    <div className="flex flex-col items-center gap-2">
      <div
        {...rootProps}
        aria-label="Upload a new profile photo"
        className="group relative block cursor-pointer rounded-full focus-visible:ring-2 focus-visible:ring-art focus-visible:outline-hidden"
      >
        <Avatar size="lg" className="size-20">
          {displayUrl ? <AvatarImage src={displayUrl} alt="avatar" /> : null}
          <AvatarFallback>
            <UserIcon size={24} />
          </AvatarFallback>
        </Avatar>
        <span
          className={cn(
            "absolute inset-0 flex items-center justify-center rounded-full bg-[color-mix(in_oklab,var(--ink)_50%,transparent)] text-paper",
            "fine:opacity-0 fine:motion-reveal fine:group-focus-within:opacity-100 fine:group-hover:opacity-100 fine:group-data-[drag]:opacity-100 coarse:hidden",
            uploading && "opacity-100 coarse:flex coarse:opacity-100"
          )}
        >
          {uploading ? (
            <Loader className="size-6 animate-spin" />
          ) : (
            <UserIcon size={22} />
          )}
        </span>
        {!uploading && (
          <span
            className={cn(
              "absolute right-0 bottom-0 hidden items-center justify-center rounded-full",
              "bg-[color-mix(in_oklab,var(--ink)_55%,transparent)] text-paper",
              "size-6 coarse:flex"
            )}
          >
            <Pencil size={13} />
          </span>
        )}
        <input {...inputProps} />
      </div>

      <Button
        type="button"
        variant="link"
        size="sm"
        className="h-auto p-0 text-small"
        onClick={open}
        disabled={busy}
      >
        Change photo
      </Button>

      {currentImage ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-auto p-0 text-small text-danger"
          onClick={handleRemove}
          disabled={busy}
        >
          <Trash className="size-3" /> {removing ? "Removing…" : "Remove"}
        </Button>
      ) : null}
    </div>
  );
}
