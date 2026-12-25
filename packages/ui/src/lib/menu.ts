"use client";

import { useHaptics } from "@workspace/ui/components/haptics";
import { MENU_POPUP_SURFACE } from "@workspace/ui/lib/overlay";
import { cn } from "@workspace/ui/lib/utils";
import * as React from "react";

/* Shared menu surface & row styling for dropdown and context menus. Every
   selectable row keeps its dense 28px mark under a cursor and takes a 44px
   floor under a finger (`coarse:min-h-11`). */

export const MENU_POPUP = cn(
  MENU_POPUP_SURFACE,
  "z-50 border border-rule-strong bg-popover/80 p-1"
);

export const MENU_ITEM =
  "motion-ink relative flex min-h-7 cursor-default items-center gap-2 rounded-md px-2 py-1 text-xs/relaxed outline-hidden select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground not-data-[variant=destructive]:data-highlighted:**:text-accent-foreground data-inset:pl-7.5 data-[variant=destructive]:text-destructive data-highlighted:data-[variant=destructive]:bg-destructive/10 data-highlighted:data-[variant=destructive]:text-destructive dark:data-highlighted:data-[variant=destructive]:bg-destructive/20 data-disabled:pointer-events-none data-disabled:opacity-50 coarse:min-h-11 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-3.5 data-[variant=destructive]:*:[svg]:text-destructive";

export const MENU_TOGGLE_ITEM =
  "motion-ink relative flex min-h-7 cursor-default items-center gap-2 rounded-md py-1.5 pr-8 pl-2 text-xs outline-hidden select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground data-highlighted:**:text-accent-foreground data-inset:pl-7.5 data-disabled:pointer-events-none data-disabled:opacity-50 coarse:min-h-11 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-3.5";

export const MENU_SUB_TRIGGER =
  "motion-ink flex min-h-7 cursor-default items-center gap-2 rounded-md px-2 py-1 text-xs outline-hidden select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground data-inset:pl-7.5 data-[popup-open]:bg-accent data-[popup-open]:text-accent-foreground coarse:min-h-11 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-3.5";

/**
 * Radix's `onSelect` closed the menu unless the handler called
 * `event.preventDefault()`. Base UI items take `onClick` and close via
 * `closeOnClick`; this hands `onSelect` the click's `nativeEvent` (a real DOM
 * `Event`, so a caller's `preventDefault()` compiles and works unchanged) and
 * calls `event.preventBaseUIHandler()` when it was prevented. Keyboard
 * activation (Enter/Space) dispatches the same click, so it is covered without
 * separate handling.
 */
export function useSelectableItem<
  E extends { nativeEvent: Event; preventBaseUIHandler: () => void },
>(
  onClick: ((event: E) => void) | undefined,
  onSelect: ((event: Event) => void) | undefined
) {
  const haptic = useHaptics();
  return React.useCallback(
    (event: E) => {
      haptic();
      onClick?.(event);
      onSelect?.(event.nativeEvent);
      if (event.nativeEvent.defaultPrevented) event.preventBaseUIHandler();
    },
    [haptic, onClick, onSelect]
  );
}

/** The closed face of a control that opens a list of choices: a select's, and a searchable picker's. */
export const SELECT_TRIGGER =
  "flex w-fit max-w-full min-w-0 items-center justify-between gap-1.5 rounded-md border border-input bg-input/20 px-2 py-1.5 text-base/relaxed whitespace-nowrap motion-ink outline-none focus-visible:border-ring focus-visible:focus-ring disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-2 aria-invalid:ring-destructive/20 data-placeholder:text-muted-foreground data-[size=default]:h-7 data-[size=sm]:h-6 md:text-xs/relaxed dark:bg-input/30 dark:hover:bg-input/50 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 coarse:h-auto coarse:min-h-11 coarse:text-base [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-3.5";
