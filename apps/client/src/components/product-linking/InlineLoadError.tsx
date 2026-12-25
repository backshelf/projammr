"use client";

import { AlertCircle } from "@backshelf/icons";
import { Button } from "@workspace/ui/components/button";
import { cn } from "@workspace/ui/lib/utils";

/**
 * Compact inline load-failure recovery row for dialogs and pickers: announces
 * the error in Signal Red and offers a single-click outline `Try again` action.
 */
export function InlineLoadError({
  message,
  onRetry,
  className,
}: {
  message: string;
  onRetry: () => void;
  className?: string;
}) {
  return (
    <div
      role="alert"
      className={cn(
        "flex items-center justify-between gap-3 rounded-md border border-rule bg-paper-sunk px-3 py-2",
        className
      )}
    >
      <div className="flex min-w-0 items-center gap-2">
        <AlertCircle aria-hidden className="size-4 shrink-0 text-danger" />
        <p className="min-w-0 text-small text-danger">{message}</p>
      </div>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={onRetry}
        className="shrink-0"
      >
        Try again
      </Button>
    </div>
  );
}
