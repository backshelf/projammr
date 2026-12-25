"use client";

import { useCurrentTrack } from "@/components/music-player/player-hooks";
import { useKeyedTitle } from "@/components/hotkeys/CommandKeys";
import { SidebarTrigger, useSidebar } from "@workspace/ui/components/sidebar";
import { cn } from "@workspace/ui/lib/utils";

/**
 * Inline trigger to reopen a collapsed desktop sidebar from inside a floating
 * chrome surface (such as the detached player deck).
 */
export function SidebarReveal({ className }: { className?: string }) {
  const { state } = useSidebar();

  if (state === "expanded") return null;

  return (
    <SidebarTrigger
      className={cn("shrink-0 text-ink-soft hover:text-ink", className)}
      aria-label={"Show sidebar"}
    />
  );
}

/** The open sidebar's own button to hide it. */
export function HideSidebarButton() {
  const title = useKeyedTitle("Hide sidebar", "toggle-sidebar");
  return (
    <SidebarTrigger
      className={"shrink-0 text-ink-soft hover:text-ink"}
      aria-label={"Hide sidebar"}
      title={title}
    />
  );
}

/**
 * Standalone corner pill shown when the desktop sidebar is collapsed and no
 * track is loaded in the player, ensuring the sidebar can always be reopened
 * with a pointer as well as its key.
 */
export function FloatingSidebarReveal() {
  const { state } = useSidebar();
  const title = useKeyedTitle("Show sidebar", "toggle-sidebar");
  const current = useCurrentTrack();

  if (state === "expanded" || current !== null) return null;

  return (
    <div className={"fixed bottom-3 left-3 z-40 hidden md:block"}>
      <SidebarTrigger
        aria-label={"Show sidebar"}
        title={title}
        className={
          "size-8 rounded-md border border-glass-edge bg-glass text-ink-soft shadow-float backdrop-blur-[20px] backdrop-saturate-[1.2] hover:text-ink"
        }
      />
    </div>
  );
}
