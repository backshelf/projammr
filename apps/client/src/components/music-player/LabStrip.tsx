"use client";

import { useNowPlaying } from "@/components/music-player/now-playing-context";
import {
  useLabAltering,
  useLabSummary,
  usePlayerActions,
} from "@/components/music-player/player-hooks";
import { cn } from "@workspace/ui/lib/utils";

/** Opens the now-playing sheet on the Lab. */
export function useOpenLab() {
  const { setOpen, setView } = useNowPlaying();
  return () => {
    setView("lab");
    setOpen(true);
  };
}

/**
 * Says that the Lab is changing what is heard, and with what, for as long as
 * it does; the words open it and the button turns all of it off at once.
 */
export function LabStrip({ className }: { className?: string }) {
  const altering = useLabAltering();
  const summary = useLabSummary();
  const { setLabBypass } = usePlayerActions();
  const openLab = useOpenLab();
  if (!altering) return null;
  return (
    <div
      data-slot={"lab-strip"}
      className={cn(
        "flex min-w-0 shrink-0 items-center gap-2 rounded-xs border art-chip px-2 font-mono text-micro",
        className
      )}
    >
      <button
        type={"button"}
        onClick={openLab}
        title={summary}
        className={
          "min-w-0 flex-1 cursor-pointer truncate py-1 text-left hover:underline focus-visible:focus-ring coarse:min-h-11"
        }
      >
        {summary}
        <span className={"sr-only"}>, open the Lab</span>
      </button>
      <button
        type={"button"}
        aria-label={"Turn off the Lab"}
        onClick={() => setLabBypass(true)}
        className={
          "shrink-0 cursor-pointer py-1 text-ink underline underline-offset-4 motion-ink hover:text-art focus-visible:focus-ring coarse:min-h-11"
        }
      >
        Turn off
      </button>
    </div>
  );
}
