"use client";

import { AlertCircle } from "@backshelf/icons";
import { Button } from "@workspace/ui/components/button";
import { cn } from "@workspace/ui/lib/utils";

const COPY = {
  inline: "This audio can't be played right now.",
  compact: "Can't play audio",
} as const;

export type AudioLoadErrorVariant = keyof typeof COPY;

/**
 * Shared inline audio load error notice with a one-click Retry recovery action.
 * Uses Projammr semantic danger tokens and `role="alert"` across every playback
 * surface without exposing browser media error codes or internal asset IDs.
 */
export function AudioLoadErrorNotice({
  variant = "inline",
  onRetry,
  className,
}: {
  variant?: AudioLoadErrorVariant;
  onRetry: () => void;
  className?: string;
}) {
  if (variant === "compact") {
    return (
      <div
        role={"alert"}
        className={cn(
          "flex items-center justify-between gap-2 rounded-xs border border-danger/35 bg-[color-mix(in_oklab,var(--paper)_78%,var(--danger)_14%)] px-2 py-1 font-mono text-micro text-danger",
          className
        )}
      >
        <span className={"flex min-w-0 items-center gap-1.5"}>
          <AlertCircle aria-hidden className={"size-3.5 shrink-0"} />
          <span className={"truncate"}>{COPY.compact}</span>
        </span>
        <button
          type={"button"}
          onClick={onRetry}
          className={
            "shrink-0 cursor-pointer text-ink underline underline-offset-2 hover:text-art focus-visible:focus-ring"
          }
        >
          Retry
        </button>
      </div>
    );
  }

  return (
    <div
      role={"alert"}
      className={cn(
        "flex items-center justify-between gap-3 rounded-md border border-danger/35 bg-[color-mix(in_oklab,var(--paper)_78%,var(--danger)_14%)] px-3 py-2 font-mono text-micro text-danger",
        className
      )}
    >
      <span className={"flex min-w-0 items-center gap-2"}>
        <AlertCircle aria-hidden className={"size-4 shrink-0"} />
        <span className={"truncate"}>{COPY.inline}</span>
      </span>
      <Button
        type={"button"}
        variant={"outline"}
        size={"sm"}
        onClick={onRetry}
        className={
          "shrink-0 border-danger/40 text-danger hover:bg-danger/10 hover:text-danger"
        }
      >
        Retry
      </Button>
    </div>
  );
}
