"use client";

import {
  SEARCH_SCOPES,
  type SearchScopeId,
} from "@/components/command-palette/local-search";
import { cn } from "@workspace/ui/lib/utils";
import { useEffect, useRef } from "react";

export type ScopeCounts = Partial<Record<SearchScopeId, number>>;

/**
 * Single-row, horizontally scrollable scope filter strip directly below the
 * palette input. Selection is indicated with both ink contrast and a bottom
 * border rule (never colour alone) without shifting button dimensions.
 */
export function SearchScopeBar({
  activeScope,
  onSelect,
  counts,
  showCounts,
  projectScoped,
}: {
  activeScope: SearchScopeId;
  onSelect: (scope: SearchScopeId) => void;
  counts?: ScopeCounts;
  showCounts: boolean;
  projectScoped: boolean;
}) {
  const buttonsRef = useRef<
    Partial<Record<SearchScopeId, HTMLButtonElement | null>>
  >({});

  const visibleScopes = projectScoped
    ? SEARCH_SCOPES
    : SEARCH_SCOPES.filter(
        (scope) =>
          scope.id === "all" || scope.id === "notes" || scope.id === "commands"
      );

  useEffect(() => {
    const activeButton = buttonsRef.current[activeScope];
    activeButton?.scrollIntoView?.({
      block: "nearest",
      inline: "nearest",
    });
  }, [activeScope]);

  return (
    <div
      role="group"
      aria-label="Filter search scope"
      data-slot="search-scope-bar"
      className={cn(
        "flex items-center gap-1 overflow-x-auto border-b border-rule px-3",
        "scroll-px-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      )}
    >
      {visibleScopes.map((scope) => {
        const active = scope.id === activeScope;
        const count =
          showCounts && scope.id !== "all" ? (counts?.[scope.id] ?? 0) : 0;

        return (
          <button
            key={scope.id}
            ref={(node) => {
              buttonsRef.current[scope.id] = node;
            }}
            type="button"
            tabIndex={-1}
            aria-pressed={active}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onSelect(scope.id)}
            className={cn(
              "relative flex min-h-9 shrink-0 cursor-pointer items-center gap-1.5 px-2.5 text-small whitespace-nowrap outline-hidden motion-ink coarse:min-h-11",
              "text-ink-soft hover:text-ink",
              "focus-visible:ring-2 focus-visible:ring-ring/30",
              active &&
                "text-ink after:absolute after:inset-x-1.5 after:bottom-0 after:border-b-2 after:border-art"
            )}
          >
            <span>{scope.label}</span>
            {count > 0 && (
              <span
                className={cn(
                  "font-mono text-micro tabular-nums",
                  active ? "text-ink-soft" : "text-ink-faint"
                )}
              >
                {count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
