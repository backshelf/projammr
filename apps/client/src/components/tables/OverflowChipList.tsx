"use client";

import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@workspace/ui/components/popover";
import { cn } from "@workspace/ui/lib/utils";
import type { ReactNode } from "react";

/**
 * Renders inline chips or links on a single non-wrapping line so table cells
 * stay within `--table-row-h`. One is drawn, shortened to fit, and a second
 * where the cell is wide enough for both to be read (16rem); the rest collapse
 * behind a `+N` pill that opens a popover with the full list. The width is the
 * cell's own, by container query, so nothing is measured per row.
 */
export function OverflowChipList<T>({
  items,
  getKey,
  renderItem,
  overflowLabel = "items",
  trailing,
  className,
  listClassName,
}: {
  items: readonly T[];
  getKey: (item: T, index: number) => string | number;
  renderItem: (item: T, index: number) => ReactNode;
  /** Plural noun for the `+N` pill's accessible name ("Show all 3 labels"). */
  overflowLabel?: string;
  /** Optional control kept visible after the strip (e.g. a "+" picker trigger). */
  trailing?: ReactNode;
  className?: string;
  /** Extra classes for the inline item strip. */
  listClassName?: string;
}) {
  const visible = items.slice(0, 2);

  return (
    <div
      className={cn(
        "@container flex w-full min-w-0 flex-nowrap items-center gap-1",
        className
      )}
    >
      {visible.length > 0 && (
        <div
          className={cn(
            "flex min-w-0 flex-nowrap items-center gap-1 overflow-hidden",
            listClassName
          )}
        >
          {visible.map((item, index) => (
            <span
              key={getKey(item, index)}
              className={cn(
                "min-w-0 items-center",
                index === 0 ? "flex" : "hidden @3xs:flex"
              )}
            >
              {renderItem(item, index)}
            </span>
          ))}
        </div>
      )}
      {items.length > 1 && (
        <Popover>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label={`Show all ${items.length} ${overflowLabel}`}
              onClick={(e) => e.stopPropagation()}
              className={cn(
                "inline-flex h-5 shrink-0 items-center rounded-full border border-rule bg-paper-sunk px-1.5 font-mono text-micro text-ink-soft tabular-nums motion-ink hover:border-rule-strong hover:text-ink",
                items.length === 2 && "@3xs:hidden"
              )}
            >
              <span className="@3xs:hidden">+{items.length - 1}</span>
              <span className="hidden @3xs:inline">+{items.length - 2}</span>
            </button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-auto max-w-72 p-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {items.map((item, index) => (
                <span
                  key={getKey(item, index)}
                  className="inline-flex items-center"
                >
                  {renderItem(item, index)}
                </span>
              ))}
            </div>
          </PopoverContent>
        </Popover>
      )}
      {trailing}
    </div>
  );
}
