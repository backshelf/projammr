import {
  useEffect,
  useId,
  useRef,
  useState,
  type JSX,
  type KeyboardEvent,
  type RefObject,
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
import { usePanelActions } from "../panel-actions";
import { PanelHead } from "../panel-head";
import { DeepTrackDetails } from "../set/deep-diff-details";
import { useCommand } from "../use-command";

const ARROW = "\u2192";

type VersionOption = {
  roleLabel: "Your current version" | "Incoming version";
  branch: string;
  pick: TrackPick;
  side: TrackSideSummary;
  diff?: DeepTrackDiff;
};

/**
 * Track version picker screen for paused merges (`.dit/MERGE_STATE`) and rebases (`.dit/REBASE_STATE`).
 *
 * Renders each conflicting track as two full-width stacked selectable version cards with plain-language labels,
 * normalized rebase branch roles so "Your current version" always reflects the producer's active branch,
 * `@workspace/session-diff` deep diff details, a live-updating Ableton Live notice banner, and "Apply choices" +
 * "Cancel update" actions.
 */
export function MergeConflictScreen({
  merge,
}: {
  merge: MergeConflictSnapshot;
}): JSX.Element {
  const { go } = usePanelActions();
  const focusTarget = useFocusTarget();
  const pickCmd = useCommand();
  const continueCmd = useCommand();
  const abortCmd = useCommand();
  const [confirmCancel, setConfirmCancel] = useState(false);
  const cancelUpdateBtnRef = useRef<HTMLButtonElement>(null);
  const keepChoosingBtnRef = useRef<HTMLButtonElement>(null);
  const prevConfirmCancelRef = useRef(confirmCancel);

  useEffect(() => {
    if (prevConfirmCancelRef.current === confirmCancel) return;
    prevConfirmCancelRef.current = confirmCancel;
    if (confirmCancel) {
      keepChoosingBtnRef.current?.focus();
    } else {
      cancelUpdateBtnRef.current?.focus();
    }
  }, [confirmCancel]);

  const totalCount = merge.conflicts.length;
  const resolvedCount = merge.conflicts.filter(
    (conflict) => merge.picks[conflict.key] !== undefined
  ).length;
  const allResolved = totalCount > 0 && resolvedCount === totalCount;
  const progressPercent =
    totalCount === 0 ? 100 : Math.round((resolvedCount / totalCount) * 100);

  const isRebase = merge.mode === "rebase";
  const stepText =
    isRebase && merge.step !== null
      ? ` \u00b7 Save ${merge.step.current} of ${merge.step.total}`
      : "";
  const lede = isRebase ? (
    <>
      Updating <span className="font-mono text-ink">{merge.targetBranch}</span>{" "}
      with changes from{" "}
      <span className="font-mono text-ink">{merge.sourceBranch}</span> in{" "}
      <span className="font-medium text-ink">{merge.set}</span>
      {stepText}.
    </>
  ) : (
    <>
      Combining changes from{" "}
      <span className="font-mono text-ink">{merge.sourceBranch}</span> into{" "}
      <span className="font-mono text-ink">{merge.targetBranch}</span> in{" "}
      <span className="font-medium text-ink">{merge.set}</span>.
    </>
  );

  const anyPending = pickCmd.pending || continueCmd.pending || abortCmd.pending;
  const error = continueCmd.error ?? abortCmd.error ?? pickCmd.error;

  function leaveConflict(): void {
    void call("close_merge_conflict");
    go("repos");
  }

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

  async function cancelUpdate(): Promise<void> {
    pickCmd.clear();
    continueCmd.clear();
    if (await abortCmd.run(() => call("abort_merge"))) {
      setConfirmCancel(false);
    }
  }

  const primaryLabel = continueCmd.pending ? "Applying\u2026" : "Apply choices";

  return (
    <div className="flex flex-col gap-4">
      <PanelHead
        title="Choose track versions"
        lede={lede}
        back
        onBack={leaveConflict}
        blocking={false}
      />

      <div className="flex flex-col gap-1.5 border-b border-rule pb-3">
        <div className="flex items-center gap-2">
          <Progress
            className="flex-1"
            value={progressPercent}
            aria-label="Conflict resolution progress"
            aria-valuenow={progressPercent}
            indicatorClassName="bg-ink"
          />
          <span
            role="status"
            aria-live="polite"
            aria-atomic="true"
            className="shrink-0 font-mono text-micro text-ink-soft tabular-nums"
          >
            {resolvedCount} / {totalCount} resolved
          </span>
        </div>
        {isRebase && merge.step !== null && (
          <span className={cn(LABEL, "text-ink-soft tabular-nums")}>
            Step {merge.step.current}/{merge.step.total}
          </span>
        )}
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
            Live to apply choices.
          </p>
        </div>
      )}

      <ul className="flex flex-col gap-3" aria-label="Track conflicts">
        {merge.conflicts.map((conflict, index) => (
          <ConflictCard
            key={conflict.key}
            conflict={conflict}
            isRebase={isRebase}
            currentBranch={merge.targetBranch}
            incomingBranch={merge.sourceBranch}
            pick={merge.picks[conflict.key] ?? null}
            disabled={anyPending}
            onFirstMount={index === 0 ? focusTarget : undefined}
            onPick={(pick) => pickTrack(conflict.key, pick)}
          />
        ))}
      </ul>

      <ErrorLine error={error} />

      <div className="flex items-center justify-between gap-2 border-t border-rule pt-3">
        {confirmCancel ? (
          <div
            role="group"
            aria-label="Confirm cancel update"
            className="flex flex-1 flex-wrap items-center justify-between gap-2"
          >
            <span className="text-small text-ink">
              Discard choices and cancel update?
            </span>
            <div className="flex items-center gap-2">
              <Button
                ref={keepChoosingBtnRef}
                type="button"
                size="lg"
                variant="ghost"
                disabled={anyPending}
                onClick={() => setConfirmCancel(false)}
              >
                Keep choosing
              </Button>
              <Button
                type="button"
                size="lg"
                variant="outline"
                disabled={anyPending}
                onClick={() => void cancelUpdate()}
                className="text-danger hover:text-danger"
              >
                {abortCmd.pending ? "Canceling\u2026" : "Yes, cancel update"}
              </Button>
            </div>
          </div>
        ) : (
          <>
            <Button
              ref={cancelUpdateBtnRef}
              type="button"
              size="lg"
              variant="outline"
              disabled={anyPending}
              onClick={() => setConfirmCancel(true)}
              className="text-danger hover:text-danger"
            >
              Cancel update
            </Button>
            <Button
              type="button"
              size="lg"
              disabled={!allResolved || merge.targetOpenInLive || anyPending}
              onClick={complete}
            >
              {primaryLabel}
            </Button>
          </>
        )}
      </div>
    </div>
  );
}

function ConflictCard({
  conflict,
  isRebase,
  currentBranch,
  incomingBranch,
  pick,
  disabled,
  onFirstMount,
  onPick,
}: {
  conflict: TrackConflict;
  isRebase: boolean;
  currentBranch: string;
  incomingBranch: string;
  pick: TrackPick | null;
  disabled: boolean;
  onFirstMount?: (node: HTMLElement | null) => void;
  onPick: (pick: TrackPick) => void;
}): JSX.Element {
  const headingId = useId();
  const currentBtnRef = useRef<HTMLButtonElement>(null);
  const incomingBtnRef = useRef<HTMLButtonElement>(null);

  // Normalize rebase branch roles: during a rebase, `dit-core`'s `theirs` holds the producer's
  // active branch commit being replayed and `ours` holds the incoming `onto` branch.
  const currentOption: VersionOption = isRebase
    ? {
        roleLabel: "Your current version",
        branch: currentBranch,
        pick: "theirs",
        side: conflict.theirs,
        diff: conflict.theirsDiff,
      }
    : {
        roleLabel: "Your current version",
        branch: currentBranch,
        pick: "ours",
        side: conflict.ours,
        diff: conflict.oursDiff,
      };

  const incomingOption: VersionOption = isRebase
    ? {
        roleLabel: "Incoming version",
        branch: incomingBranch,
        pick: "ours",
        side: conflict.ours,
        diff: conflict.oursDiff,
      }
    : {
        roleLabel: "Incoming version",
        branch: incomingBranch,
        pick: "theirs",
        side: conflict.theirs,
        diff: conflict.theirsDiff,
      };

  const options: [VersionOption, VersionOption] = [
    currentOption,
    incomingOption,
  ];
  const selectedOption =
    pick === currentOption.pick
      ? currentOption
      : pick === incomingOption.pick
        ? incomingOption
        : null;
  const swatchColor = currentOption.side.color ?? incomingOption.side.color;

  function assignCurrentRef(node: HTMLButtonElement | null): void {
    currentBtnRef.current = node;
    onFirstMount?.(node);
  }

  function onRadioKeyDown(
    index: 0 | 1,
    event: KeyboardEvent<HTMLButtonElement>
  ): void {
    if (
      event.key === "ArrowRight" ||
      event.key === "ArrowDown" ||
      event.key === "ArrowLeft" ||
      event.key === "ArrowUp"
    ) {
      event.preventDefault();
      const nextIndex: 0 | 1 = index === 0 ? 1 : 0;
      const nextOption = options[nextIndex];
      onPick(nextOption.pick);
      (nextIndex === 0 ? currentBtnRef : incomingBtnRef).current?.focus();
    }
  }

  const currentTabIndex = pick === incomingOption.pick ? -1 : 0;
  const incomingTabIndex = pick === incomingOption.pick ? 0 : -1;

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
          <span
            className={cn(
              LABEL,
              "shrink-0 rounded bg-paper-sunk px-1.5 py-0.5 text-ink-soft"
            )}
          >
            {conflict.kind}
          </span>
        </div>
        {selectedOption !== null ? (
          <span className="shrink-0 font-mono text-micro text-ink-soft">
            Selected: {selectedOption.branch}
          </span>
        ) : (
          <span className={cn(LABEL, "shrink-0 text-warn")}>Unresolved</span>
        )}
      </div>

      <div
        role="radiogroup"
        aria-label={`Choose version for ${conflict.name}`}
        className="flex flex-col divide-y divide-rule"
      >
        <VersionOptionRow
          buttonRef={assignCurrentRef}
          trackName={conflict.name}
          option={currentOption}
          selected={pick === currentOption.pick}
          tabIndex={currentTabIndex}
          disabled={disabled}
          onClick={() => onPick(currentOption.pick)}
          onKeyDown={(event) => onRadioKeyDown(0, event)}
        />
        <VersionOptionRow
          buttonRef={incomingBtnRef}
          trackName={conflict.name}
          option={incomingOption}
          selected={pick === incomingOption.pick}
          tabIndex={incomingTabIndex}
          disabled={disabled}
          onClick={() => onPick(incomingOption.pick)}
          onKeyDown={(event) => onRadioKeyDown(1, event)}
        />
      </div>
    </li>
  );
}

function VersionOptionRow({
  buttonRef,
  trackName,
  option,
  selected,
  tabIndex,
  disabled,
  onClick,
  onKeyDown,
}: {
  buttonRef:
    | ((node: HTMLButtonElement | null) => void)
    | RefObject<HTMLButtonElement | null>;
  trackName: string;
  option: VersionOption;
  selected: boolean;
  tabIndex: number;
  disabled: boolean;
  onClick: () => void;
  onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void;
}): JSX.Element {
  const summary = option.diff ? summarizeTrackDeepDiff(option.diff).label : "";
  const renamed = !option.side.deleted && option.side.name !== trackName;

  return (
    <button
      ref={buttonRef}
      type="button"
      role="radio"
      aria-checked={selected}
      tabIndex={tabIndex}
      disabled={disabled}
      onClick={onClick}
      onKeyDown={onKeyDown}
      className={cn(
        "flex w-full items-start justify-between gap-2.5 border-l-2 px-3 py-2.5 text-left transition-colors focus-visible:focus-ring-inset disabled:opacity-50",
        selected
          ? "border-l-ink bg-paper-sunk/70"
          : "border-l-transparent bg-paper hover:bg-paper-sunk/40"
      )}
    >
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className={cn(LABEL, "shrink-0 text-ink-soft")}>
            {option.roleLabel}
          </span>
          <span aria-hidden className="text-ink-faint">
            {"\u00b7"}
          </span>
          <span
            title={option.branch}
            className="min-w-0 truncate font-mono text-micro text-ink"
          >
            {option.branch}
          </span>
        </div>

        {option.side.deleted ? (
          <p className="text-micro text-ink-faint line-through">
            Removed in this version
          </p>
        ) : (
          <>
            {renamed && (
              <p className="text-small [overflow-wrap:anywhere] text-ink">
                {option.side.name}
              </p>
            )}
            <p className="font-mono text-micro [overflow-wrap:anywhere] text-ink">
              {option.side.devices.length > 0
                ? option.side.devices.join(` ${ARROW} `)
                : "No devices"}
            </p>
          </>
        )}

        {option.diff !== undefined && (
          <div className="mt-1 flex flex-col gap-1.5 border-t border-rule/60 pt-2">
            {summary !== "" && (
              <p className="text-micro [overflow-wrap:anywhere] text-ink-soft">
                {summary}
              </p>
            )}
            <DeepTrackDetails track={option.diff} />
          </div>
        )}
      </div>

      <span
        aria-hidden
        className={cn(
          "mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border transition-colors",
          selected
            ? "border-ink bg-ink text-paper"
            : "border-rule-strong bg-paper"
        )}
      >
        {selected && <Check className="size-2.5" />}
      </span>
    </button>
  );
}
