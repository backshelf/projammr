"use client";
import { CommandKeys } from "@/components/hotkeys/CommandKeys";
import { AppLink } from "@/components/navigation/AppLink";
import { Plus } from "@backshelf/icons";
import {
  Collapsible,
  CollapsibleChevron,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@workspace/ui/components/collapsible";
import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
} from "@workspace/ui/components/sidebar";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@workspace/ui/components/tooltip";
import { SIDEBAR_EYEBROW } from "@workspace/ui/lib/shell";
import { cn } from "@workspace/ui/lib/utils";
import type { ReactNode } from "react";

/**
 * One sidebar section under its heading. Whether it is collapsed is its
 * owner's to hold: the group shows `collapsed` and reports a toggle through
 * `onCollapsedChange`, so the state can live wherever the shell keeps it.
 */
export function CollapsibleGroup({
  label,
  hrefNew,
  newLabel,
  newCommand,
  hrefAll,
  separator = false,
  hint,
  whenCollapsed,
  collapsed,
  onCollapsedChange,
  children,
}: {
  label: string;
  hrefNew?: string;
  /** The "+" link's accessible name and tooltip — the entity it creates
   *  ("New track"), since `label` names the group ("Tracks") instead. */
  newLabel?: string;
  /** The command that opens the same form, whose key the tooltip shows. */
  newCommand?: string;
  hrefAll?: string;
  separator?: boolean;
  hint?: string;
  /** Shown at the heading's end while the list is folded away. */
  whenCollapsed?: ReactNode;
  collapsed: boolean;
  onCollapsedChange: (collapsed: boolean) => void;
  children: ReactNode;
}) {
  const open = !collapsed;

  return (
    <SidebarGroup className={cn(separator && "border-t border-rule pt-3")}>
      <Collapsible
        open={open}
        onOpenChange={(next) => onCollapsedChange(!next)}
      >
        <div className="flex h-6 items-center gap-0.5 pr-0.5 pl-2">
          {hrefAll ? (
            <SidebarGroupLabel asChild>
              <AppLink
                href={hrefAll}
                className={cn(SIDEBAR_EYEBROW, "text-ink-soft hover:text-ink")}
              >
                {label}
              </AppLink>
            </SidebarGroupLabel>
          ) : (
            <SidebarGroupLabel className={cn(SIDEBAR_EYEBROW, "text-ink-soft")}>
              {label}
            </SidebarGroupLabel>
          )}
          <CollapsibleTrigger
            className="flex size-6 shrink-0 items-center justify-center rounded-sm text-ink-faint motion-ink hover:text-ink focus-visible:focus-ring"
            aria-label={open ? `Collapse ${label}` : `Expand ${label}`}
          >
            <CollapsibleChevron />
          </CollapsibleTrigger>
          {collapsed && whenCollapsed}
          {hint && (
            <span
              className={cn(
                SIDEBAR_EYEBROW,
                "ml-auto hidden min-w-0 truncate text-ink-faint @[13.5rem]/sidebar:inline"
              )}
            >
              {hint}
            </span>
          )}
          {hrefNew && newLabel && (
            <Tooltip>
              <TooltipTrigger asChild>
                <AppLink
                  href={hrefNew}
                  aria-label={newLabel}
                  className={cn(
                    "flex size-6 shrink-0 items-center justify-center rounded-sm text-ink-soft motion-ink hover:text-ink focus-visible:focus-ring",
                    !hint && "ml-auto"
                  )}
                >
                  <Plus className="size-3.5" aria-hidden />
                </AppLink>
              </TooltipTrigger>
              <TooltipContent>
                {newLabel}
                {newCommand && <CommandKeys id={newCommand} />}
              </TooltipContent>
            </Tooltip>
          )}
        </div>
        <CollapsibleContent>
          <SidebarGroupContent className="pt-1">{children}</SidebarGroupContent>
        </CollapsibleContent>
      </Collapsible>
    </SidebarGroup>
  );
}
