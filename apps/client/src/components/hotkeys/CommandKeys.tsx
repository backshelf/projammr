"use client";

import { useCommandKey } from "@/components/commands/provider";
import { comboLabel } from "@/components/hotkeys/combo-format";
import { useIsApplePlatform } from "@workspace/ui/hooks/use-apple-platform";

/**
 * The key that runs a command now, as text for a menu row or a tooltip.
 * Nothing when the command has none. Hidden from a screen reader, whose
 * reading of the control should stay its name, and on a touchscreen.
 */
export function CommandKeys({ id }: { id: string }) {
  const combo = useCommandKey(id);
  const apple = useIsApplePlatform();
  if (!combo) return null;
  return (
    <span
      aria-hidden
      data-slot="command-keys"
      className="ml-auto shrink-0 pl-3 font-sub text-micro text-ink-faint coarse:hidden"
    >
      {comboLabel(combo, apple)}
    </span>
  );
}

/** A control's `title` with the key that runs it, spelled for this computer: "Show sidebar (Ctrl+B)". */
export function useKeyedTitle(label: string, id: string): string {
  const combo = useCommandKey(id);
  const apple = useIsApplePlatform();
  return combo ? `${label} (${comboLabel(combo, apple)})` : label;
}
