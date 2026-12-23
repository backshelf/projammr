import { RetryButton } from "@/components/feedback/RetryButton";
import { LABEL } from "@workspace/ui/lib/shell";
import { cn } from "@workspace/ui/lib/utils";

/**
 * Inline error state for failed server reads. Uses Projammr's flat sunk-paper
 * surface with a signal-red left hairline, tracked-caps eyebrow, neutral ink
 * recovery copy, and an in-place retry button so failed reads never masquerade
 * as empty studio data.
 */
export function ReadErrorState({
  title,
  detail,
  eyebrow = "LOAD FAILED",
  variant = "block",
  onRetry,
  className,
}: {
  title: string;
  detail?: string;
  eyebrow?: string;
  variant?: "block" | "compact";
  onRetry?: () => void;
  className?: string;
}) {
  const compact = variant === "compact";

  return (
    <div
      role="alert"
      data-slot="read-error-state"
      data-variant={variant}
      className={cn(
        "flex flex-wrap items-center justify-between border border-l-2 border-rule border-l-danger bg-paper-sunk",
        compact ? "gap-2.5 px-3 py-2" : "gap-4 px-4 py-3.5",
        className
      )}
    >
      <div
        className={cn(
          "flex min-w-0 flex-1 flex-col",
          compact ? "gap-0.5" : "gap-1"
        )}
      >
        <span className={cn(LABEL, "text-danger")}>{eyebrow}</span>
        <p
          className={cn(
            "text-pretty text-ink",
            compact ? "text-small font-medium" : "text-body font-medium"
          )}
        >
          {title}
        </p>
        {detail && (
          <p
            className={cn(
              "text-pretty text-ink-soft",
              compact ? "text-micro" : "text-small"
            )}
          >
            {detail}
          </p>
        )}
      </div>
      <RetryButton
        size={compact ? "xs" : "sm"}
        onRetry={onRetry}
        className="shrink-0"
      />
    </div>
  );
}
