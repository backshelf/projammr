import type { JSX } from "react";
import { Button } from "@workspace/ui/components/button";
import { cn } from "@workspace/ui/lib/utils";

import type { StatusLine } from "./status-model";

export type StatusAction = {
  label: string;
  pendingLabel?: string;
  pending?: boolean;
  onClick: () => void;
};

/** The lines as quiet notes beside a hairline, a problem in the danger ink; nothing, with no gap, when there are none. */
export function StatusLines({
  lines,
  action,
}: {
  lines: readonly StatusLine[];
  /** Optional inline action button rendered on lines marked `retryable`. */
  action?: StatusAction;
}): JSX.Element | null {
  if (lines.length === 0) return null;
  return (
    <div className="flex flex-col gap-2">
      {lines.map((line) => {
        const lineAction = line.retryable ? action : undefined;
        return (
          <div
            key={line.key}
            className={cn(
              "flex items-center justify-between gap-3 border-l pl-3",
              line.tone === "problem" ? "border-danger" : "border-rule-strong"
            )}
          >
            <p
              role={line.tone === "problem" ? "alert" : "status"}
              className={cn(
                "min-w-0 text-small text-pretty",
                line.tone === "problem" ? "text-danger" : "text-ink-soft"
              )}
            >
              {line.text}
            </p>
            {lineAction && (
              <Button
                type="button"
                variant="outline"
                size="default"
                className="shrink-0"
                disabled={lineAction.pending}
                onClick={lineAction.onClick}
              >
                {lineAction.pending && lineAction.pendingLabel
                  ? lineAction.pendingLabel
                  : lineAction.label}
              </Button>
            )}
          </div>
        );
      })}
    </div>
  );
}
