import { cn } from "@workspace/ui/lib/utils";
import * as React from "react";

/**
 * Shared styles for native `<select>` elements used in simple form and filter
 * controls where OS-native menus (including mobile wheel/sheet pickers) and
 * built-in assistive-technology semantics are preferred over the custom Base UI
 * `Select` popup in `@workspace/ui/components/select`.
 *
 * Uses `border-input` (`--rule-strong`) for >= 3:1 boundary contrast on
 * `bg-paper` and pairs `outline-none` with `focus-visible:border-ring` and
 * `focus-visible:focus-ring` so keyboard focus renders a buffered two-color
 * ring that survives Windows Forced Colors Mode.
 *
 * @public
 */
const NATIVE_SELECT_CLASS = cn(
  "h-8 rounded-(--radius) border border-input bg-paper px-2.5 text-small text-ink motion-ink outline-none",
  "focus-visible:border-ring focus-visible:focus-ring",
  "disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50",
  "aria-invalid:border-destructive",
  "coarse:min-h-11 coarse:text-lead"
);

/**
 * Styled native `<select>` primitive for simple form, sort, and filter controls.
 * Use `@workspace/ui/components/select` when custom rich option rendering is
 * required; use `NativeSelect` when native platform menus are preferred.
 */
function NativeSelect({ className, ...props }: React.ComponentProps<"select">) {
  return (
    <select
      data-slot="native-select"
      className={cn(NATIVE_SELECT_CLASS, className)}
      {...props}
    />
  );
}

export { NATIVE_SELECT_CLASS, NativeSelect };
