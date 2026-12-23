"use client";

import { ChevronDown, ChevronUp } from "@backshelf/icons";
import {
  IconButton,
  type IconButtonProps,
} from "@workspace/ui/components/icon-button";
import { cn } from "@workspace/ui/lib/utils";
import { useEffect, useRef } from "react";

export type ReorderControlsProps = {
  /** Human-readable name of the item being reordered, used in button labels. */
  label: string;
  /** Whether moving the item earlier in the list is possible. */
  canMoveUp: boolean;
  /** Whether moving the item later in the list is possible. */
  canMoveDown: boolean;
  onMoveUp: () => void;
  onMoveDown: () => void;
  /** An async reorder call is in flight: lock via `aria-disabled` so focus is preserved. */
  pending?: boolean;
  size?: IconButtonProps["size"];
  className?: string;
  buttonClassName?: string;
};

/**
 * Inline Move up and Move down icon buttons providing a single-pointer and
 * keyboard alternative to drag-to-reorder. Disables boundary actions natively,
 * locks in-flight moves via `aria-disabled` so keyboard focus is not dropped,
 * and restores focus to the active button (or its sibling at a boundary) after
 * the row moves in the DOM.
 */
export function ReorderControls({
  label,
  canMoveUp,
  canMoveDown,
  onMoveUp,
  onMoveDown,
  pending = false,
  size = "default",
  className,
  buttonClassName,
}: ReorderControlsProps) {
  const upRef = useRef<HTMLButtonElement>(null);
  const downRef = useRef<HTMLButtonElement>(null);
  const pendingFocusRef = useRef<"up" | "down" | null>(null);

  // Reordering moves the row in the DOM, which drops focus from the button
  // that triggered it. Restore focus to the same button, or to its sibling once
  // the item reaches the first or last boundary and that button disables.
  useEffect(() => {
    const direction = pendingFocusRef.current;
    if (direction === null) return;
    pendingFocusRef.current = null;
    const target =
      direction === "up"
        ? canMoveUp
          ? upRef.current
          : downRef.current
        : canMoveDown
          ? downRef.current
          : upRef.current;
    target?.focus();
  });

  const handleMove = (direction: "up" | "down") => {
    if (pending) return;
    pendingFocusRef.current = direction;
    if (direction === "up") {
      onMoveUp();
    } else {
      onMoveDown();
    }
  };

  return (
    <span
      data-slot="reorder-controls"
      className={cn(
        "inline-flex shrink-0 items-center gap-0.5 coarse:gap-1",
        className
      )}
    >
      <IconButton
        ref={upRef}
        size={size}
        aria-label={`Move ${label} up`}
        disabled={!canMoveUp}
        aria-disabled={pending || undefined}
        onClick={(e) => {
          e.stopPropagation();
          handleMove("up");
        }}
        className={buttonClassName}
      >
        <ChevronUp aria-hidden />
      </IconButton>
      <IconButton
        ref={downRef}
        size={size}
        aria-label={`Move ${label} down`}
        disabled={!canMoveDown}
        aria-disabled={pending || undefined}
        onClick={(e) => {
          e.stopPropagation();
          handleMove("down");
        }}
        className={buttonClassName}
      >
        <ChevronDown aria-hidden />
      </IconButton>
    </span>
  );
}
