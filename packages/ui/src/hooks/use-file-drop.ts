"use client";

import { useLatestRef } from "@workspace/ui/hooks/use-latest-ref";
import { matchesAccept, refusedFilesMessage } from "@workspace/ui/lib/accept";
import * as React from "react";
import { toast } from "sonner";

/**
 * The behaviour behind a drop target: click or keyboard to open the file
 * picker, drag state while a file is over it, and one `onFiles` for both a
 * drop and a pick. Spread `rootProps` on the target and `inputProps` on a
 * hidden file input inside it. With `accept`, a file of another kind is
 * refused by name rather than handed on. A file the input already holds when it
 * hydrates is taken as a pick: its change event had nobody listening. After
 * that the input's own `change` is listened to rather than React's, which React
 * drops while it is starting a view transition.
 */
export function useFileDrop({
  onFiles,
  accept: accepted,
  disabled = false,
}: {
  onFiles: (files: File[]) => void;
  accept?: string;
  disabled?: boolean;
}) {
  const inputRef = React.useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = React.useState(false);

  const open = React.useCallback(() => {
    if (!disabled) inputRef.current?.click();
  }, [disabled]);

  const accept = React.useCallback(
    (list: FileList | null) => {
      if (disabled || !list || list.length === 0) return;
      const files = Array.from(list);
      const refused = accepted
        ? files.filter((file) => !matchesAccept(file, accepted))
        : [];
      if (accepted && refused.length > 0) {
        toast.error(refusedFilesMessage(refused, accepted));
      }
      const taken = files.filter((file) => !refused.includes(file));
      if (taken.length > 0) onFiles(taken);
    },
    [disabled, onFiles, accepted]
  );

  const takePicked = (input: HTMLInputElement) => {
    accept(input.files);
    // Reset so the same file can be picked again.
    input.value = "";
  };

  const takePickedRef = useLatestRef(takePicked);
  React.useEffect(() => {
    const input = inputRef.current;
    if (input?.files?.length) takePickedRef.current(input);
  }, [takePickedRef]);

  // A ref callback, so an input that is rendered later is listened to as well.
  const attachInput = React.useCallback(
    (input: HTMLInputElement) => {
      inputRef.current = input;
      const onChange = () => takePickedRef.current(input);
      input.addEventListener("change", onChange);
      return () => {
        input.removeEventListener("change", onChange);
        inputRef.current = null;
      };
    },
    [takePickedRef]
  );

  const rootProps = {
    role: "button" as const,
    tabIndex: 0,
    "data-drag": dragging || undefined,
    "aria-disabled": disabled || undefined,
    onClick: open,
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        open();
      }
    },
    onDragOver: (e: React.DragEvent) => {
      e.preventDefault();
      if (!disabled) setDragging(true);
    },
    onDragLeave: (e: React.DragEvent) => {
      if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
      setDragging(false);
    },
    onDrop: (e: React.DragEvent) => {
      e.preventDefault();
      setDragging(false);
      accept(e.dataTransfer.files);
    },
  };

  const inputProps = {
    ref: attachInput,
    type: "file" as const,
    accept: accepted,
    className: "hidden",
  };

  return { dragging, open, rootProps, inputProps };
}
