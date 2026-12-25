import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type JSX,
  type KeyboardEvent,
} from "react";
import { ChevronDown, GitFork, GitMerge } from "@backshelf/icons";
import { Popover, PopoverContent } from "@workspace/ui/components/popover";
import { LABEL } from "@workspace/ui/lib/shell";
import { cn } from "@workspace/ui/lib/utils";

import { call } from "../bridge";
import { ErrorLine } from "../error-line";
import type { BranchRow, MergeMode, OpenSet } from "../ipc";
import { useCommand } from "../use-command";

function BranchActionTrigger({
  mode,
  currentBranch,
  otherBranches,
  liveHasSetOpen,
  hasUncommitted,
  hasArtwork,
}: {
  mode: MergeMode;
  currentBranch: string;
  otherBranches: readonly BranchRow[];
  liveHasSetOpen: boolean;
  hasUncommitted: boolean;
  hasArtwork: boolean;
}): JSX.Element {
  const listId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listboxRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const cmd = useCommand();

  const label = mode === "merge" ? "Merge" : "Rebase";
  const heading =
    mode === "merge"
      ? `Merge into ${currentBranch}`
      : `Rebase ${currentBranch} onto`;
  const listLabel =
    mode === "merge"
      ? `Branches to merge into ${currentBranch}`
      : `Branches to rebase ${currentBranch} onto`;

  useEffect(() => {
    if (open) {
      listboxRef.current?.focus();
    }
  }, [open]);

  const clampedActive =
    otherBranches.length === 0
      ? 0
      : Math.min(activeIndex, otherBranches.length - 1);
  const activeOptionId =
    otherBranches.length > 0 ? `${listId}-opt-${clampedActive}` : undefined;

  function openPopover(): void {
    cmd.clear();
    setActiveIndex(0);
    setOpen(true);
  }

  function closePopover(): void {
    setOpen(false);
    cmd.clear();
    triggerRef.current?.focus();
  }

  async function chooseBranch(branchName: string): Promise<void> {
    const command = mode === "merge" ? "start_merge" : "start_rebase";
    const ok = await cmd.run(() => call(command, { branch: branchName }));
    if (ok) {
      closePopover();
    }
  }

  function onTriggerKeyDown(event: KeyboardEvent<HTMLButtonElement>): void {
    if (event.key === "ArrowDown" && !open) {
      event.preventDefault();
      openPopover();
    }
  }

  function onListKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if (otherBranches.length === 0) return;
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        setActiveIndex((index) => (index + 1) % otherBranches.length);
        break;
      case "ArrowUp":
        event.preventDefault();
        setActiveIndex(
          (index) => (index - 1 + otherBranches.length) % otherBranches.length
        );
        break;
      case "Home":
        event.preventDefault();
        setActiveIndex(0);
        break;
      case "End":
        event.preventDefault();
        setActiveIndex(otherBranches.length - 1);
        break;
      case "Enter":
      case " ": {
        event.preventDefault();
        const chosen = otherBranches[clampedActive];
        if (chosen && !cmd.pending) void chooseBranch(chosen.name);
        break;
      }
      case "Escape":
        event.preventDefault();
        event.stopPropagation();
        closePopover();
        break;
    }
  }

  const Icon = mode === "merge" ? GitMerge : GitFork;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => (open ? closePopover() : openPopover())}
        onKeyDown={onTriggerKeyDown}
        className={cn(
          "inline-flex min-h-6 items-center gap-1 rounded-sm px-1.5 py-0.5 text-micro transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-art",
          hasArtwork
            ? "on-art-soft hover:bg-ink/10 hover:text-ink"
            : "text-ink-soft hover:bg-ink/6 hover:text-ink"
        )}
      >
        <Icon aria-hidden className="size-3 shrink-0 opacity-80" />
        <span>{label}</span>
        <ChevronDown aria-hidden className="size-2.5 shrink-0 opacity-70" />
      </button>

      <Popover
        open={open}
        onOpenChange={(next) => {
          if (!next) closePopover();
          else openPopover();
        }}
      >
        <PopoverContent
          align="start"
          anchor={triggerRef}
          className="w-60 gap-2 p-2"
        >
          <p className={cn(LABEL, "truncate px-2 pt-0.5 text-ink-soft")}>
            {heading}
          </p>
          <div
            ref={listboxRef}
            id={listId}
            role="listbox"
            aria-label={listLabel}
            aria-activedescendant={activeOptionId}
            tabIndex={0}
            onKeyDown={onListKeyDown}
            className="group/list flex max-h-44 flex-col gap-0.5 overflow-y-auto rounded-sm outline-none focus-visible:focus-ring-inset"
          >
            {otherBranches.map((branch, index) => {
              const isActive = index === clampedActive;
              return (
                <div
                  key={branch.name}
                  id={`${listId}-opt-${index}`}
                  role="option"
                  aria-selected={isActive}
                  aria-disabled={cmd.pending || undefined}
                  data-active={isActive || undefined}
                  onMouseEnter={() => setActiveIndex(index)}
                  onClick={() => {
                    if (!cmd.pending) void chooseBranch(branch.name);
                  }}
                  className={cn(
                    "flex cursor-pointer items-center justify-between gap-2 rounded-sm px-2 py-1.5 text-small text-ink select-none",
                    isActive && "bg-ink/7",
                    "group-focus-visible/list:data-[active]:focus-ring-inset",
                    "hover:bg-ink/7",
                    cmd.pending && "pointer-events-none opacity-60"
                  )}
                >
                  <span className="min-w-0 truncate">{branch.name}</span>
                  {branch.workingChanged && (
                    <>
                      <span
                        aria-hidden="true"
                        className="size-1.5 shrink-0 rounded-full bg-art"
                        title="Uncommitted changes"
                      />
                      <span className="sr-only">Uncommitted changes</span>
                    </>
                  )}
                </div>
              );
            })}
          </div>
          {cmd.error === null && liveHasSetOpen && (
            <p className="px-2 text-micro text-pretty text-ink-soft">
              Close this set in Live to {mode}.
            </p>
          )}
          {cmd.error === null && !liveHasSetOpen && hasUncommitted && (
            <p className="px-2 text-micro text-pretty text-ink-soft">
              Commit your changes on {currentBranch} first.
            </p>
          )}
          {cmd.error !== null && (
            <div className="px-2">
              <ErrorLine error={cmd.error} />
            </div>
          )}
        </PopoverContent>
      </Popover>
    </>
  );
}

/**
 * Compact "Merge" and "Rebase" triggers in the Set screen's branch area, shown whenever another branch exists to
 * merge from or rebase onto.
 */
export function MergeActions({
  open,
  branches,
  live,
  hasUncommitted = false,
  hasArtwork = false,
}: {
  open: OpenSet;
  branches: readonly BranchRow[];
  live: boolean;
  hasUncommitted?: boolean;
  hasArtwork?: boolean;
}): JSX.Element | null {
  const currentBranch = open.branch;
  const otherBranches = useMemo(
    () =>
      currentBranch === null
        ? []
        : branches.filter((branch) => branch.name !== currentBranch),
    [branches, currentBranch]
  );

  if (currentBranch === null || otherBranches.length === 0) return null;

  const liveHasSetOpen = live && open.signal !== "saves";

  return (
    <div
      role="group"
      aria-label="Branch merge and rebase"
      className="flex items-center gap-1"
    >
      <BranchActionTrigger
        mode="merge"
        currentBranch={currentBranch}
        otherBranches={otherBranches}
        liveHasSetOpen={liveHasSetOpen}
        hasUncommitted={hasUncommitted}
        hasArtwork={hasArtwork}
      />
      <BranchActionTrigger
        mode="rebase"
        currentBranch={currentBranch}
        otherBranches={otherBranches}
        liveHasSetOpen={liveHasSetOpen}
        hasUncommitted={hasUncommitted}
        hasArtwork={hasArtwork}
      />
    </div>
  );
}
