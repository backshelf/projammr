import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type JSX,
  type KeyboardEvent,
  type SubmitEvent,
} from "react";
import { Check, ChevronDown, GitBranch, Plus } from "@backshelf/icons";
import { Button } from "@workspace/ui/components/button";
import { Popover, PopoverContent } from "@workspace/ui/components/popover";
import { LABEL } from "@workspace/ui/lib/shell";
import { cn } from "@workspace/ui/lib/utils";

import { call } from "../bridge";
import { ErrorLine } from "../error-line";
import type { BranchRow, OpenSet } from "../ipc";
import { PanelInput } from "../panel-input";
import { describeFailure, useCommand } from "../use-command";

/**
 * Keyboard-accessible branch picker listbox + inline "New branch" creation flow for `SetMasthead`.
 *
 * Switching branches delegates to Rust's `switch_branch`, which refuses cleanly when Live currently has the set open.
 * Creating a branch validates live via `validate_branch_name` and calls `create_branch`.
 */
export function BranchPicker({
  open,
  branches,
  live,
  hasArtwork,
}: {
  open: OpenSet;
  branches: readonly BranchRow[];
  live: boolean;
  hasArtwork: boolean;
}): JSX.Element | null {
  const currentBranch = open.branch;
  const listId = useId();
  const refusalId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listboxRef = useRef<HTMLDivElement>(null);
  const newBranchInputRef = useRef<HTMLInputElement>(null);

  const [popoverOpen, setPopoverOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [draftName, setDraftName] = useState("");
  const [nameRefusal, setNameRefusal] = useState<string | null>(null);
  const askedRef = useRef(0);

  const switchCmd = useCommand();
  const createCmd = useCommand();

  const items = useMemo<readonly BranchRow[]>(() => {
    if (branches.length > 0) return branches;
    if (currentBranch === null) return [];
    return [
      {
        name: currentBranch,
        file: open.path,
        saveCount: 0,
        workingChanged: false,
      },
    ];
  }, [branches, currentBranch, open.path]);

  const currentIndex = useMemo(() => {
    if (currentBranch === null) return 0;
    const found = items.findIndex((item) => item.name === currentBranch);
    return found >= 0 ? found : 0;
  }, [items, currentBranch]);

  const [activeIndex, setActiveIndex] = useState(currentIndex);

  useEffect(() => {
    if (!popoverOpen) return;
    if (creating) {
      newBranchInputRef.current?.focus();
    } else {
      listboxRef.current?.focus();
    }
  }, [popoverOpen, creating]);

  if (currentBranch === null) return null;

  const liveHasSetOpen = live && open.signal !== "saves";
  const clampedActive =
    items.length === 0 ? 0 : Math.min(activeIndex, items.length - 1);
  const activeOptionId =
    items.length > 0 ? `${listId}-opt-${clampedActive}` : undefined;

  function openPopover(): void {
    switchCmd.clear();
    createCmd.clear();
    setCreating(false);
    setActiveIndex(currentIndex);
    setPopoverOpen(true);
  }

  function closePopover(): void {
    setPopoverOpen(false);
    setCreating(false);
    setDraftName("");
    setNameRefusal(null);
    switchCmd.clear();
    createCmd.clear();
    triggerRef.current?.focus();
  }

  async function pickBranch(branchName: string): Promise<void> {
    if (branchName === currentBranch) {
      closePopover();
      return;
    }
    const ok = await switchCmd.run(() =>
      call("switch_branch", { set: open.path, branch: branchName })
    );
    if (ok) {
      closePopover();
    }
  }

  function onTriggerKeyDown(event: KeyboardEvent<HTMLButtonElement>): void {
    if (event.key === "ArrowDown" && !popoverOpen) {
      event.preventDefault();
      openPopover();
    }
  }

  function onListKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if (items.length === 0) return;
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        setActiveIndex((index) => (index + 1) % items.length);
        break;
      case "ArrowUp":
        event.preventDefault();
        setActiveIndex((index) => (index - 1 + items.length) % items.length);
        break;
      case "Home":
        event.preventDefault();
        setActiveIndex(0);
        break;
      case "End":
        event.preventDefault();
        setActiveIndex(items.length - 1);
        break;
      case "Enter":
      case " ": {
        event.preventDefault();
        const chosen = items[clampedActive];
        if (chosen) void pickBranch(chosen.name);
        break;
      }
      case "Escape":
        event.preventDefault();
        event.stopPropagation();
        closePopover();
        break;
    }
  }

  function editDraftName(value: string): void {
    setDraftName(value);
    createCmd.clear();
    const ask = ++askedRef.current;
    if (value.trim() === "") {
      setNameRefusal(null);
      return;
    }
    call("validate_branch_name", { name: value }).then(
      () => {
        if (ask === askedRef.current) setNameRefusal(null);
      },
      (reason: unknown) => {
        if (ask === askedRef.current) setNameRefusal(describeFailure(reason));
      }
    );
  }

  function openCreateForm(): void {
    switchCmd.clear();
    createCmd.clear();
    setDraftName("");
    setNameRefusal(null);
    setCreating(true);
  }

  function cancelCreate(): void {
    createCmd.clear();
    setDraftName("");
    setNameRefusal(null);
    setActiveIndex(currentIndex);
    setCreating(false);
  }

  function onFormKeyDown(event: KeyboardEvent<HTMLFormElement>): void {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      cancelCreate();
    }
  }

  async function submitCreate(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    const trimmed = draftName.trim();
    if (trimmed === "" || nameRefusal !== null) return;
    const ok = await createCmd.run(() =>
      call("create_branch", { set: open.path, name: trimmed })
    );
    if (ok) {
      setDraftName("");
      setNameRefusal(null);
      setActiveIndex(currentIndex);
      setCreating(false);
    }
  }

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={popoverOpen}
        aria-label={`Branch ${currentBranch}`}
        onClick={() => (popoverOpen ? closePopover() : openPopover())}
        onKeyDown={onTriggerKeyDown}
        className={cn(
          "-ml-1 inline-flex max-w-full items-center gap-1 rounded-sm px-1 py-0.5 text-small transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-art",
          hasArtwork ? "on-art hover:bg-ink/10" : "text-ink hover:bg-ink/6"
        )}
      >
        <GitBranch aria-hidden className="size-3 shrink-0 opacity-80" />
        <span className="truncate">{currentBranch}</span>
        <ChevronDown aria-hidden className="size-3 shrink-0 opacity-70" />
      </button>

      <Popover
        open={popoverOpen}
        onOpenChange={(next) => {
          if (!next) closePopover();
          else openPopover();
        }}
      >
        <PopoverContent
          align="start"
          anchor={triggerRef}
          className="w-64 gap-2 p-2"
        >
          {creating ? (
            <form
              onSubmit={(event) => void submitCreate(event)}
              onKeyDown={onFormKeyDown}
              className="flex flex-col gap-2"
            >
              <p className={cn(LABEL, "px-0.5 text-ink-soft")}>New branch</p>
              <PanelInput
                ref={newBranchInputRef}
                aria-label="New branch name"
                placeholder="alt-mix"
                value={draftName}
                onChange={(event) => editDraftName(event.target.value)}
                spellCheck={false}
                autoComplete="off"
                aria-invalid={
                  nameRefusal !== null || createCmd.error !== null || undefined
                }
                aria-describedby={
                  nameRefusal !== null || createCmd.error !== null
                    ? refusalId
                    : undefined
                }
              />
              <ErrorLine
                id={refusalId}
                error={nameRefusal ?? createCmd.error}
              />
              <div className="flex items-center gap-1.5">
                <Button
                  type="submit"
                  disabled={
                    createCmd.pending ||
                    nameRefusal !== null ||
                    draftName.trim() === ""
                  }
                >
                  {createCmd.pending ? "Creating\u2026" : "Create branch"}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={createCmd.pending}
                  onClick={cancelCreate}
                >
                  Cancel
                </Button>
              </div>
            </form>
          ) : (
            <>
              <p className={cn(LABEL, "px-2 pt-0.5 text-ink-soft")}>Branches</p>
              <div
                ref={listboxRef}
                id={listId}
                role="listbox"
                aria-label="Branches"
                aria-activedescendant={activeOptionId}
                tabIndex={0}
                onKeyDown={onListKeyDown}
                className="group/list flex max-h-48 flex-col gap-0.5 overflow-y-auto rounded-sm outline-none focus-visible:focus-ring-inset"
              >
                {items.map((branch, index) => {
                  const isCurrent = branch.name === currentBranch;
                  const isActive = index === clampedActive;
                  return (
                    <div
                      key={branch.name}
                      id={`${listId}-opt-${index}`}
                      role="option"
                      aria-selected={isCurrent}
                      data-active={isActive || undefined}
                      onMouseEnter={() => setActiveIndex(index)}
                      onClick={() => void pickBranch(branch.name)}
                      className={cn(
                        "flex cursor-pointer items-center justify-between gap-2 rounded-sm px-2 py-1.5 text-small text-ink select-none",
                        isActive && "bg-ink/7",
                        "group-focus-visible/list:data-[active]:focus-ring-inset",
                        "hover:bg-ink/7"
                      )}
                    >
                      <span className="flex min-w-0 items-center gap-1.5">
                        <span className="flex size-3.5 shrink-0 items-center justify-center">
                          {isCurrent && (
                            <Check aria-hidden className="size-3.5 text-art" />
                          )}
                        </span>
                        <span className="truncate">{branch.name}</span>
                      </span>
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
              {liveHasSetOpen &&
                items.length > 1 &&
                switchCmd.error === null && (
                  <p className="px-2 text-micro text-pretty text-ink-soft">
                    Close this set in Live to switch branches.
                  </p>
                )}
              {switchCmd.error !== null && (
                <div className="px-2">
                  <ErrorLine error={switchCmd.error} />
                </div>
              )}
              <div className="border-t border-rule pt-1.5">
                <Button
                  type="button"
                  variant="ghost"
                  disabled={switchCmd.pending}
                  onClick={openCreateForm}
                  className="w-full justify-start gap-1.5 px-2"
                >
                  <Plus aria-hidden className="size-3.5" />
                  New branch
                </Button>
              </div>
            </>
          )}
        </PopoverContent>
      </Popover>
    </>
  );
}
