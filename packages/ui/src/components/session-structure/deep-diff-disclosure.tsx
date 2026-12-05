"use client";

import {
  hasDeepTrackDetails,
  summarizeTrackDeepDiff,
  type DeepTrackDiff,
  type TrackDeepDiffBadge,
} from "@workspace/session-diff";
import {
  DeepTrackDetails,
  type DeepDiffStatus,
} from "@workspace/ui/components/session-structure/deep-diff-details";
import { cn } from "@workspace/ui/lib/utils";
import { ChevronRight } from "@backshelf/icons";
import { Fragment, useId, useState, type ReactNode } from "react";

const FALLBACK_COPY: Record<"pruned" | "unavailable" | "error", string> = {
  pruned: "Deep details are no longer stored for one of these saves.",
  unavailable: "Deep details are not available for this comparison.",
  error: "Couldn’t load deep track details.",
};

function DeepTrackSummaryChips({
  badges,
}: {
  badges: readonly TrackDeepDiffBadge[];
}) {
  return (
    <span className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-0.5 tabular-nums">
      {badges.map((badge, index) => (
        <Fragment key={badge.kind}>
          {index > 0 && (
            <span aria-hidden className="text-ink-faint">
              ·
            </span>
          )}
          <span data-deep-badge={badge.kind}>{badge.label}</span>
        </Fragment>
      ))}
    </span>
  );
}

function LoadingSkeleton() {
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex flex-col gap-2 py-0.5"
    >
      <p className="text-micro text-ink-soft">Loading track details…</p>
      <div aria-hidden className="flex flex-col gap-1.5">
        <div className="h-2 w-40 rounded-sm bg-[color-mix(in_oklab,var(--ink)_8%,transparent)]" />
        <div className="h-2 w-28 rounded-sm bg-[color-mix(in_oklab,var(--ink)_6%,transparent)]" />
      </div>
    </div>
  );
}

/**
 * Interactive per-track disclosure controller for `StructureOutline`.
 * Renders a keyboard-accessible disclosure trigger (`aria-expanded`,
 * `aria-controls`) with concise summary chips when loaded, invokes
 * `onRequestDeepDiff` lazily on expand while `"idle"`, and displays loading,
 * fallback, or structured `DeepTrackDetails` inside the disclosure region.
 */
export function DeepTrackDisclosure({
  trackName,
  deepTrack,
  status,
  reason,
  onRequestDeepDiff,
  panelClassName,
  children,
}: {
  trackName: string;
  deepTrack?: DeepTrackDiff;
  status: DeepDiffStatus;
  reason?: string | null;
  onRequestDeepDiff?: () => void;
  panelClassName?: string;
  /** Wrapper slot that receives the disclosure trigger to place on the track row. */
  children: (trigger: ReactNode) => ReactNode;
}) {
  const [expanded, setExpanded] = useState(false);
  const panelId = useId();

  const summary = deepTrack ? summarizeTrackDeepDiff(deepTrack) : null;
  const hasDetails = deepTrack != null && hasDeepTrackDetails(deepTrack);

  const showTrigger =
    hasDetails ||
    expanded ||
    (status === "idle" && onRequestDeepDiff != null) ||
    status === "loading" ||
    status === "pruned" ||
    status === "unavailable" ||
    status === "error";

  const handleToggle = () => {
    const next = !expanded;
    setExpanded(next);
    if (next && status === "idle") {
      onRequestDeepDiff?.();
    }
  };

  const trigger = showTrigger ? (
    <button
      type="button"
      data-slot="deep-diff-trigger"
      aria-expanded={expanded}
      aria-controls={panelId}
      onClick={handleToggle}
      className={cn(
        "group/deep-trigger inline-flex min-h-7 shrink-0 items-center gap-1.5 rounded-sm border px-2 py-0.5 text-left font-mono text-micro text-ink-soft",
        expanded
          ? "border-rule-strong bg-paper-sunk/70 text-ink"
          : "border-rule/80 bg-transparent hover:border-rule-strong hover:bg-[color-mix(in_oklab,var(--ink)_4%,transparent)] hover:text-ink",
        "motion-ink focus-visible:ring-2 focus-visible:ring-ring/30 focus-visible:outline-none",
        "coarse:min-h-11 coarse:px-2.5"
      )}
    >
      <ChevronRight
        size={12}
        aria-hidden
        className={cn(
          "shrink-0 text-ink-faint motion-move",
          expanded && "rotate-90 text-ink-soft"
        )}
      />
      <span className="sr-only">
        {expanded ? "Hide" : "Show"} {trackName} deep diff details
      </span>
      {summary && summary.badges.length > 0 ? (
        <DeepTrackSummaryChips badges={summary.badges} />
      ) : (
        <span>{status === "loading" && expanded ? "Loading…" : "Details"}</span>
      )}
    </button>
  ) : null;

  const renderBody = () => {
    if (status === "loading") {
      return <LoadingSkeleton />;
    }

    if (status === "pruned" || status === "unavailable" || status === "error") {
      const message = reason?.trim() || FALLBACK_COPY[status];
      return (
        <div
          role={status === "error" ? "alert" : "status"}
          className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1.5"
        >
          <p
            className={cn(
              "text-small",
              status === "error" ? "text-danger" : "text-ink-soft"
            )}
          >
            {message}
          </p>
          {status === "error" && onRequestDeepDiff != null && (
            <button
              type="button"
              onClick={onRequestDeepDiff}
              className="rounded-sm px-1.5 py-0.5 text-micro text-art underline-offset-2 motion-ink hover:underline focus-visible:ring-2 focus-visible:ring-ring/30 focus-visible:outline-none coarse:min-h-11"
            >
              Try again
            </button>
          )}
        </div>
      );
    }

    if (status === "ok") {
      if (deepTrack && hasDetails) {
        return <DeepTrackDetails track={deepTrack} />;
      }
      return (
        <p className="text-micro text-ink-soft">
          No mixer, device, clip, or automation changes recorded on this track.
        </p>
      );
    }

    return <LoadingSkeleton />;
  };

  return (
    <>
      {children(trigger)}
      {showTrigger && (
        <div
          id={panelId}
          role="region"
          aria-label={`${trackName} deep diff details`}
          data-slot="deep-diff-panel"
          className={cn(
            !expanded && "hidden",
            "border-t border-rule/70 bg-paper-sunk/55 px-3 py-3 pl-9 phone:pl-5",
            panelClassName
          )}
        >
          {expanded && renderBody()}
        </div>
      )}
    </>
  );
}

/**
 * Controlled `<details>` wrapper for outline group tracks: renders the initial
 * `open` attribute cleanly for SSR while preserving user clicks and imperative
 * `details.open = true` stepper reveals across React re-renders.
 */
export function GroupDisclosure({
  defaultOpen,
  unchanged,
  className,
  children,
}: {
  defaultOpen: boolean;
  unchanged: boolean;
  className?: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const [prevDefaultOpen, setPrevDefaultOpen] = useState(defaultOpen);
  if (defaultOpen !== prevDefaultOpen) {
    setPrevDefaultOpen(defaultOpen);
    if (defaultOpen) setOpen(true);
  }

  return (
    <details
      data-unchanged={unchanged ? "" : undefined}
      className={className}
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      {children}
    </details>
  );
}
