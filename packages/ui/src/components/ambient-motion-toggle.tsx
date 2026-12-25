"use client";

import { Pause, Play } from "@backshelf/icons";
import {
  APPEARANCE,
  type AppearanceValue,
} from "@workspace/settings/appearance";
import {
  IconButton,
  type IconButtonProps,
} from "@workspace/ui/components/icon-button";
import { useAppearance } from "@workspace/ui/lib/appearance";

export type AmbientMotionToggleProps = Omit<
  IconButtonProps,
  "aria-pressed" | "children" | "onClick" | "onToggle"
> & {
  /** Called with the next ambient state (`"on"` or `"off"`) after toggling `<html>`. */
  onToggle?: (next: AppearanceValue<"ambient">) => void;
};

/**
 * Icon-only pause/resume control for infinite ambient background motion
 * (`.masthead__field`, `.wash` lobes, film grain). Mirrors `data-ambient="off"`
 * on `<html>` so `motion.css` stops ambient loops immediately while keeping
 * `aria-pressed` synced to external attribute mutations.
 */
export function AmbientMotionToggle({
  onToggle,
  ...props
}: AmbientMotionToggleProps) {
  const ambient = useAppearance("ambient");
  const paused = ambient === "off";

  function handleClick() {
    const next: AppearanceValue<"ambient"> = paused ? "on" : "off";
    if (typeof document !== "undefined") {
      if (next === "off") {
        document.documentElement.setAttribute(
          APPEARANCE.ambient.attribute,
          "off"
        );
      } else {
        document.documentElement.removeAttribute(APPEARANCE.ambient.attribute);
      }
    }
    onToggle?.(next);
  }

  return (
    <IconButton
      data-slot="ambient-motion-toggle"
      aria-pressed={paused}
      aria-label="Pause ambient motion"
      title={paused ? "Resume ambient motion" : "Pause ambient motion"}
      onClick={handleClick}
      {...props}
    >
      {paused ? <Play aria-hidden="true" /> : <Pause aria-hidden="true" />}
    </IconButton>
  );
}
