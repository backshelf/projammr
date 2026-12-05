"use client";

import { ChevronDown, GitBranch } from "@backshelf/icons";
import { pluralizeCount } from "@workspace/session-diff/format";
import { Button } from "@workspace/ui/components/button";
import {
  ResponsivePicker,
  ResponsivePickerContent,
  ResponsivePickerEmpty,
  ResponsivePickerItem,
  ResponsivePickerList,
  ResponsivePickerSearch,
  ResponsivePickerTrigger,
} from "@workspace/ui/components/responsive-picker";
import type { SessionBranch } from "@workspace/ui/lib/commit-log";
import {
  defaultFormatters,
  type Formatters,
} from "@workspace/ui/lib/formatters";
import { LABEL } from "@workspace/ui/lib/shell";
import { cn } from "@workspace/ui/lib/utils";
import {
  type KeyboardEvent,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

export type BranchPickerProps = {
  /** Active branches for the session (`GET /sessions/:id/branches`). */
  branches: readonly SessionBranch[];
  /** Currently selected branch name. */
  value: string;
  /** Called when the viewer picks a branch. */
  onChange: (branchName: string) => void;
  format?: Formatters;
  /** Fixed "now" for deterministic relative dates (SSR and tests). */
  asOf?: Date;
  disabled?: boolean;
  size?: "sm" | "default";
  /** Accessible label prefix for the trigger and listbox. */
  label?: string;
  align?: "start" | "center" | "end";
  className?: string;
};

function branchMeta(
  branch: SessionBranch,
  format: Formatters,
  asOf: Date | null
): string {
  const count =
    branch.commitCount > 0
      ? pluralizeCount(branch.commitCount, "commit")
      : branch.saveCount > 0
        ? pluralizeCount(branch.saveCount, "save")
        : "No saves yet";
  const stamp = branch.lastCommitAt ?? branch.lastSaveAt;
  return stamp && asOf ? `${count} · ${format.relative(stamp, asOf)}` : count;
}

const noSubscribe = () => () => {};
const currentMinute = () => Math.floor(Date.now() / 60_000);

/**
 * Keyboard-accessible branch listbox for a session's active dit branches.
 * Renders a desktop Popover and a mobile bottom sheet through `ResponsivePicker`,
 * with full ARIA listbox/option semantics (`ArrowUp`/`ArrowDown`/`Home`/`End`,
 * `Enter`/`Space` to select, `Escape` to close and restore focus).
 */
export function BranchPicker({
  branches,
  value,
  onChange,
  format,
  asOf,
  disabled = false,
  size = "sm",
  label = "Branch",
  align = "start",
  className,
}: BranchPickerProps) {
  const formats = format ?? defaultFormatters();
  const clientMinute = useSyncExternalStore(
    noSubscribe,
    currentMinute,
    () => null
  );
  const effectiveAsOf = useMemo(
    () =>
      asOf ?? (clientMinute !== null ? new Date(clientMinute * 60_000) : null),
    [asOf, clientMinute]
  );
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const triggerRef = useRef<HTMLButtonElement>(null);

  const searchable = branches.length > 6;
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return branches;
    return branches.filter((branch) =>
      branch.name.toLowerCase().includes(needle)
    );
  }, [branches, query]);

  if (branches.length === 0) return null;

  const activeName =
    branches.find((branch) => branch.name === value)?.name ??
    value ??
    branches[0]!.name;

  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    if (!next) setQuery("");
  };

  const handleTriggerKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setOpen(true);
    }
  };

  const handleListKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      handleOpenChange(false);
      triggerRef.current?.focus();
      return;
    }
    if (event.key === "Enter" || event.key === " ") {
      const focused = document.activeElement;
      if (
        focused instanceof HTMLButtonElement &&
        focused.getAttribute("role") === "option" &&
        event.currentTarget.contains(focused)
      ) {
        event.preventDefault();
        focused.click();
        triggerRef.current?.focus();
      }
    }
  };

  return (
    <ResponsivePicker
      open={open}
      onOpenChange={handleOpenChange}
      title="Switch branch"
    >
      <ResponsivePickerTrigger asChild>
        <Button
          ref={triggerRef}
          type="button"
          variant="outline"
          size={size}
          disabled={disabled}
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-label={`${label}: ${activeName}`}
          onKeyDown={handleTriggerKeyDown}
          className={cn("max-w-full min-w-0 gap-1.5", className)}
        >
          <GitBranch
            data-icon="inline-start"
            aria-hidden
            className="shrink-0 text-ink-soft"
          />
          <span className="max-w-40 truncate">{activeName}</span>
          <ChevronDown
            data-icon="inline-end"
            aria-hidden
            className="shrink-0 text-ink-faint"
          />
        </Button>
      </ResponsivePickerTrigger>

      <ResponsivePickerContent
        title="Switch branch"
        align={align}
        desktopClassName="w-72"
      >
        {searchable && (
          <ResponsivePickerSearch
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Filter branches…"
            aria-label="Filter branches"
          />
        )}
        <ResponsivePickerList
          aria-label={label === "Branch" ? "Branches" : label}
          onKeyDown={handleListKeyDown}
        >
          {filtered.length === 0 ? (
            <ResponsivePickerEmpty>No matching branches.</ResponsivePickerEmpty>
          ) : (
            filtered.map((branch) => {
              const selected = branch.name === activeName;
              return (
                <ResponsivePickerItem
                  key={branch.id}
                  selected={selected}
                  onSelect={() => {
                    if (branch.name !== activeName) onChange(branch.name);
                    triggerRef.current?.focus();
                  }}
                  description={
                    <span className="tabular-nums">
                      {branchMeta(branch, formats, effectiveAsOf)}
                    </span>
                  }
                >
                  <span className="inline-flex max-w-full items-baseline gap-2">
                    <span className="truncate">{branch.name}</span>
                    {branch.isCurrent && (
                      <span className={cn(LABEL, "shrink-0 text-art")}>
                        current
                      </span>
                    )}
                  </span>
                </ResponsivePickerItem>
              );
            })
          )}
        </ResponsivePickerList>
      </ResponsivePickerContent>
    </ResponsivePicker>
  );
}
