"use client";

import {
  AudioImportContext,
  useAudioImport,
} from "@/components/audio-import/audio-import-context";
import { AudioImportDialog } from "@/components/audio-import/AudioImportDialog";
import { usePageDrop } from "@/components/uploads/page-drop";
import { useProjectRole } from "@/hooks/use-project-role";
import { Upload } from "@backshelf/icons";
import { AUDIO_ACCEPT, isAudioFileName } from "@workspace/api/lib/upload";
import { Button } from "@workspace/ui/components/button";
import { refusedFilesMessage } from "@workspace/ui/lib/accept";
import {
  type ComponentProps,
  type PropsWithChildren,
  useCallback,
  useMemo,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";

/**
 * Makes tracks out of audio files: wrap a page in it and the page takes files
 * dropped anywhere on it, and {@link ImportAudioButton} or
 * {@link useAudioImport} open the picker. Files are reviewed before anything is
 * made, one track each. `collectionId` and `trackId` are only where the review
 * starts from.
 */
export function AudioImportProvider({
  projectId,
  collectionId,
  trackId,
  canImport,
  pageDrop = true,
  children,
}: PropsWithChildren<{
  projectId: number;
  /** The collection new tracks go in unless another is picked. */
  collectionId?: number;
  /** The track a single file is offered to as its next version. */
  trackId?: number;
  /** Defaults to what the project role allows. */
  canImport?: boolean;
  /** Whether files dropped on the page are imported. */
  pageDrop?: boolean;
}>) {
  const role = useProjectRole();
  const enabled = canImport ?? role?.can("editor") ?? false;
  const inputRef = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [open, setOpen] = useState(false);
  /** Tells one set of files from the next, so each review starts fresh. */
  const [batch, setBatch] = useState(0);

  const importFiles = useCallback((picked: File[]) => {
    const audio = picked.filter((file) => isAudioFileName(file.name));
    const refused = picked.filter((file) => !isAudioFileName(file.name));
    if (refused.length > 0) {
      toast.error(refusedFilesMessage(refused, AUDIO_ACCEPT));
    }
    if (audio.length === 0) return;
    setFiles(audio);
    setBatch((n) => n + 1);
    setOpen(true);
  }, []);

  usePageDrop(
    { label: "Drop audio to make tracks", onFiles: importFiles },
    enabled && pageDrop
  );

  const value = useMemo(
    () =>
      enabled
        ? { openPicker: () => inputRef.current?.click(), importFiles }
        : null,
    [enabled, importFiles]
  );

  return (
    <AudioImportContext value={value}>
      {children}
      {enabled && (
        <input
          ref={inputRef}
          type="file"
          accept={AUDIO_ACCEPT}
          multiple
          hidden
          aria-label="Audio files to import"
          onChange={(event) => {
            importFiles(Array.from(event.target.files ?? []));
            // Reset so the same file can be picked again.
            event.target.value = "";
          }}
        />
      )}
      {batch > 0 && (
        <AudioImportDialog
          key={batch}
          projectId={projectId}
          files={files}
          initialCollectionId={collectionId}
          initialTrackId={trackId}
          open={open}
          onOpenChange={setOpen}
        />
      )}
    </AudioImportContext>
  );
}

/** Opens the picker of the {@link AudioImportProvider} around it; nothing for
 *  a viewer. */
export function ImportAudioButton({
  children = (
    <>
      <Upload />
      Import audio
    </>
  ),
  ...props
}: Omit<ComponentProps<typeof Button>, "onClick">) {
  const audioImport = useAudioImport();
  if (!audioImport) return null;
  return (
    <Button {...props} onClick={audioImport.openPicker}>
      {children}
    </Button>
  );
}
