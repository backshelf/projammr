import {
  useEffect,
  useId,
  useRef,
  useState,
  type JSX,
  type KeyboardEvent,
} from "react";
import { AlertTriangle, Check } from "@backshelf/icons";
import {
  summarizeTrackDeepDiff,
  type DeepTrackDiff,
} from "@workspace/session-diff";
import { Button } from "@workspace/ui/components/button";
import { Progress } from "@workspace/ui/components/progress";
import { TrackSwatch } from "@workspace/ui/components/session-structure/track-swatch";
import { LABEL } from "@workspace/ui/lib/shell";
import { cn } from "@workspace/ui/lib/utils";

import { call } from "../bridge";
import { ErrorLine } from "../error-line";
import { useFocusTarget } from "../focus-target";
import type {
  MergeConflictSnapshot,
  TrackConflict,
  TrackPick,
  TrackSideSummary,
} from "../ipc";
import { PanelHead } from "../panel-head";
import { DeepTrackDetails } from "../set/deep-diff-details";
import { useCommand } from "../use-command";

const ARROW = "\u2192";

/**
 * Track conflict resolution screen for paused merges (`.dit/MERGE_STATE`) and rebases (`.dit/REBASE_STATE`).
 *
 * Renders each conflicting track side-by-side with both branches' track name, kind, device chain, and
 * `@workspace/session-diff` deep diff details, a keyboard-accessible "Keep ours" / "Keep theirs" radiogroup, a
 * live-updating waiting banner whenever Ableton Live holds the target file open, and "Complete merge" / "Continue
 * rebase" + "Abort" actions.
 */
export function MergeConflictScreen({
  merge,
}: {
  merge: MergeConflictSnapshot;
}): JSX.Element {
  const focusTarget = useFocusTarget();
  const pickCmd = useCommand();
  const continueCmd = useCommand();
  const abortCmd = useCommand();
  const [confirmAbort, setConfirmAbort] = useState(false);
  const abortBtnRef = useRef<HTMLButtonElement>(null);
  const cancelAbortBtnRef = useRef<HTMLButtonElement>(null);
  const prevConfirmAbortRef = useRef(confirmAbort);

  useEffect(() => {
    if (prevConfirmAbortRef.current === confirmAbort) return;
    prevConfirmAbortRef.current = confirmAbort;
    if (confirmAbort) {
      cancelAbortBtnRef.current?.focus();
    } else {
      abortBtnRef.current?.focus();
    }
  }, [confirmAbort]);

  const totalCount = merge.conflicts.length;
  const resolvedCount = merge.conflicts.filter(
    (conflict) => merge.picks[conflict.key] !== undefined
  ).length;
  const allResolved = totalCount > 0 && resolvedCount === totalCount;
  const progressPercent =
    totalCount === 0 ? 100 : Math.round((resolvedCount / totalCount) * 100);

  const isRebase = merge.mode === "rebase";
  const title = isRebase
    ? "Resolve rebase conflicts"
    : "Resolve merge conflicts";
  const stepText =
    isRebase && merge.step !== null
      ? ` \u00b7 Commit ${merge.step.current} of ${merge.step.total}`
      : "";
  const lede = isRebase
    ? `Rebasing ${merge.targetBranch} onto ${merge.sourceBranch} in ${merge.set}${stepText}.`
    : `Merging ${merge.sourceBranch} into ${merge.targetBranch} in ${merge.set}.`;

  const anyPending = pickCmd.pending || continueCmd.pending || abortCmd.pending;
  const error = continueCmd.error ?? abortCmd.error ?? pickCmd.error;

  function pickTrack(key: string, pick: TrackPick): void {
    if (merge.picks[key] === pick || anyPending) return;
    continueCmd.clear();
    abortCmd.clear();
    void pickCmd.run(() => call("pick_merge_conflict", { key, pick }));
  }

  function complete(): void {
    pickCmd.clear();
    abortCmd.clear();
    void continueCmd.run(() => call("continue_merge"));
  }

  async function abort(): Promise<void> {
    pickCmd.clear();
    continueCmd.clear();
    if (await abortCmd.run(() => call("abort_merge"))) {
      setConfirmAbort(false);
    }
  }

  const primaryLabel = continueCmd.pending
    ? isRebase
      ? "Continuing\u2026"
      : "Completing\u2026"
    : isRebase
      ? "Continue rebase"
      : "Complete merge";

  return (
    <div className="flex flex-col gap-4">
      <PanelHead title={title} lede={lede} blocking />

      <div className="flex flex-col gap-1.5">
        <div className="flex items-baseline justify-between gap-2">
          <p
            role="status"
            aria-live="polite"
            aria-atomic="true"
            className="text-small text-ink tabular-nums"
          >
            {resolvedCount} / {totalCount} resolved
          </p>
          {isRebase && merge.step !== null && (
            <span className={cn(LABEL, "text-ink-soft tabular-nums")}>
              Step {merge.step.current}/{merge.step.total}
            </span>
          )}
        </div>
        <Progress
          value={progressPercent}
          aria-label="Conflict resolution progress"
          aria-valuenow={progressPercent}
          indicatorClassName="bg-art"
        />
      </div>

      {merge.targetOpenInLive && (
        <div
          role="status"
          aria-live="polite"
          className="flex items-start gap-2 rounded-md border border-warn/40 bg-warn/8 px-3 py-2 text-small text-pretty text-ink"
        >
          <AlertTriangle
            aria-hidden
            className="mt-0.5 size-3.5 shrink-0 text-warn"
          />
          <p>
            Close <span className="font-medium">{merge.set}</span> in Ableton
            Live to complete — updates automatically
          </p>
        </div>
      )}

      <ul className="flex flex-col gap-3" aria-label="Track conflicts">
        {merge.conflicts.map((conflict, index) => (
          <ConflictCard
            key={conflict.key}
            conflict={conflict}
            oursBranch={isRebase ? merge.sourceBranch : merge.targetBranch}
            theirsBranch={isRebase ? merge.targetBranch : merge.sourceBranch}
            pick={merge.picks[conflict.key] ?? null}
            disabled={anyPending}
            onFirstMount={index === 0 ? focusTarget : undefined}
            onPick={(pick) => pickTrack(conflict.key, pick)}
          />
        ))}
      </ul>

      <ErrorLine error={error} />

      <div className="flex items-center gap-2 border-t border-rule pt-3">
        {confirmAbort ? (
          <div
            role="group"
            aria-label={`Confirm abort ${merge.mode}`}
            className="flex flex-1 flex-wrap items-center justify-between gap-2"
          >
            <span className="text-small text-ink">
              Discard picks and abort {merge.mode}?
            </span>
            <div className="flex items-center gap-2">
              <Button
                ref={cancelAbortBtnRef}
                type="button"
                size="lg"
                variant="ghost"
                disabled={anyPending}
                onClick={() => setConfirmAbort(false)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                size="lg"
                variant="outline"
                disabled={anyPending}
                onClick={() => void abort()}
                className="text-danger hover:text-danger"
              >
                {abortCmd.pending
                  ? "Aborting\u2026"
                  : isRebase
                    ? "Abort rebase"
                    : "Abort merge"}
              </Button>
            </div>
          </div>
        ) : (
          <>
            <Button
              type="button"
              size="lg"
              disabled={!allResolved || merge.targetOpenInLive || anyPending}
              onClick={complete}
            >
              {primaryLabel}
            </Button>
            <Button
              ref={abortBtnRef}
              type="button"
              size="lg"
              variant="outline"
              disabled={anyPending}
              onClick={() => setConfirmAbort(true)}
              className="text-danger hover:text-danger"
            >
              Abort
            </Button>
          </>
        )}
      </div>
    </div>
  );
}

function ConflictCard({
  conflict,
  oursBranch,
  theirsBranch,
  pick,
  disabled,
  onFirstMount,
  onPick,
}: {
  conflict: TrackConflict;
  oursBranch: string;
  theirsBranch: string;
  pick: TrackPick | null;
  disabled: boolean;
  onFirstMount?: (node: HTMLElement | null) => void;
  onPick: (pick: TrackPick) => void;
}): JSX.Element {
  const headingId = useId();
  const oursBtnRef = useRef<HTMLButtonElement>(null);
  const theirsBtnRef = useRef<HTMLButtonElement>(null);

  const swatchColor = conflict.ours.color ?? conflict.theirs.color;

  function assignOursRef(node: HTMLButtonElement | null): void {
    oursBtnRef.current = node;
    onFirstMount?.(node);
  }

  function onRadioKeyDown(
    side: TrackPick,
    event: KeyboardEvent<HTMLButtonElement>
  ): void {
    if (
      event.key === "ArrowRight" ||
      event.key === "ArrowDown" ||
      event.key === "ArrowLeft" ||
      event.key === "ArrowUp"
    ) {
      event.preventDefault();
      const next: TrackPick = side === "ours" ? "theirs" : "ours";
      onPick(next);
      (next === "ours" ? oursBtnRef : theirsBtnRef).current?.focus();
    }
  }

  const oursTabIndex = pick === "theirs" ? -1 : 0;
  const theirsTabIndex = pick === "theirs" ? 0 : -1;

  return (
    <li
      aria-labelledby={headingId}
      className={cn(
        "overflow-hidden rounded-md border bg-paper transition-colors",
        pick !== null ? "border-rule-strong" : "border-rule"
      )}
    >
      <div className="flex items-center justify-between gap-2 border-b border-rule bg-paper-sunk/60 px-3 py-2">
        <div className="flex min-w-0 items-center gap-1.5">
          {swatchColor !== undefined && <TrackSwatch color={swatchColor} />}
          <h2
            id={headingId}
            className="min-w-0 truncate text-small font-medium text-ink"
          >
            {conflict.name}
          </h2>
          <span className={cn(LABEL, "shrink-0 text-ink-faint")}>
            {conflict.kind}
          </span>
        </div>
        <span
          className={cn(
            "inline-flex shrink-0 items-center gap-1 text-micro",
            pick !== null ? "text-art" : "text-ink-faint"
          )}
        >
          {pick !== null ? (
            <>
              <Check aria-hidden className="size-3" />
              <span>{pick === "ours" ? "Ours" : "Theirs"}</span>
            </>
          ) : (
            <span className={LABEL}>Unresolved</span>
          )}
        </span>
      </div>

      <div className="grid grid-cols-2 divide-x divide-rule">
        <ConflictSide
          roleLabel="Ours"
          branch={oursBranch}
          side={conflict.ours}
          diff={conflict.oursDiff}
          selected={pick === "ours"}
        />
        <ConflictSide
          roleLabel="Theirs"
          branch={theirsBranch}
          side={conflict.theirs}
          diff={conflict.theirsDiff}
          selected={pick === "theirs"}
        />
      </div>

      <div
        role="radiogroup"
        aria-label={`Choose version for ${conflict.name}`}
        className="grid grid-cols-2 divide-x divide-rule border-t border-rule"
      >
        <button
          ref={assignOursRef}
          type="button"
          role="radio"
          aria-checked={pick === "ours"}
          tabIndex={oursTabIndex}
          disabled={disabled}
          onClick={() => onPick("ours")}
          onKeyDown={(event) => onRadioKeyDown("ours", event)}
          className={cn(
            "flex min-h-8 items-center justify-center gap-1.5 px-2 py-1.5 text-small transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-art disabled:opacity-50",
            pick === "ours"
              ? "bg-ink text-paper"
              : "bg-paper text-ink hover:bg-ink/6"
          )}
        >
          {pick === "ours" && <Check aria-hidden className="size-3.5" />}
          <span>Keep ours</span>
        </button>
        <button
          ref={theirsBtnRef}
          type="button"
          role="radio"
          aria-checked={pick === "theirs"}
          tabIndex={theirsTabIndex}
          disabled={disabled}
          onClick={() => onPick("theirs")}
          onKeyDown={(event) => onRadioKeyDown("theirs", event)}
          className={cn(
            "flex min-h-8 items-center justify-center gap-1.5 px-2 py-1.5 text-small transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-art disabled:opacity-50",
            pick === "theirs"
              ? "bg-ink text-paper"
              : "bg-paper text-ink hover:bg-ink/6"
          )}
        >
          {pick === "theirs" && <Check aria-hidden className="size-3.5" />}
          <span>Keep theirs</span>
        </button>
      </div>
    </li>
  );
}

function ConflictSide({
  roleLabel,
  branch,
  side,
  diff,
  selected,
}: {
  roleLabel: "Ours" | "Theirs";
  branch: string;
  side: TrackSideSummary;
  diff?: DeepTrackDiff;
  selected: boolean;
}): JSX.Element {
  const summary = diff ? summarizeTrackDeepDiff(diff).label : "";

  return (
    <div
      className={cn(
        "flex min-w-0 flex-col gap-2 p-2.5 transition-colors",
        selected && "bg-art/[0.06]"
      )}
    >
      <div className="flex min-w-0 flex-col gap-0.5">
        <div className="flex items-baseline justify-between gap-1">
          <span className={cn(LABEL, "text-ink-faint")}>{roleLabel}</span>
          <span
            title={branch}
            className="min-w-0 truncate text-micro text-ink-soft"
          >
            {branch}
          </span>
        </div>

        {side.deleted ? (
          <p className="text-micro text-ink-faint line-through">
            Deleted on this branch
          </p>
        ) : (
          <>
            <div className="flex min-w-0 items-baseline justify-between gap-1.5">
              <span className="min-w-0 truncate text-small text-ink">
                {side.name}
              </span>
              <span className={cn(LABEL, "shrink-0 text-ink-faint")}>
                {side.kind}
              </span>
            </div>
            <p className="text-micro [overflow-wrap:anywhere] text-ink-soft">
              {side.devices.length > 0
                ? side.devices.join(` ${ARROW} `)
                : "No devices"}
            </p>
          </>
        )}
      </div>

      {diff !== undefined && (
        <div className="flex flex-col gap-1.5 border-t border-rule/60 pt-2">
          {summary !== "" && (
            <p className="text-micro [overflow-wrap:anywhere] text-ink">
              {summary}
            </p>
          )}
          <DeepTrackDetails track={diff} />
        </div>
      )}
    </div>
  );
}
