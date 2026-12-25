"use client";

import { CurrentTrackRow } from "@/components/music-player/CurrentTrackRow";
import {
  useCurrentTrack,
  usePlayerActions,
  useUpcoming,
} from "@/components/music-player/player-hooks";
import { QueueEmpty } from "@/components/music-player/QueueEmpty";
import { Button } from "@workspace/ui/components/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@workspace/ui/components/popover";
import { Spinner } from "@workspace/ui/components/spinner";
import { LABEL } from "@workspace/ui/lib/shell";
import { cn } from "@workspace/ui/lib/utils";
import dynamic from "next/dynamic";
import { useRef } from "react";

// The sortable list pulls in dnd-kit, which every page would otherwise load
// for a popover most visits never open.
const QueueList = dynamic(() => import("./QueueList"), {
  ssr: false,
  loading: () => (
    <div className="flex justify-center py-4">
      <Spinner />
    </div>
  ),
});

/**
 * Up next, over the deck. It opens on itself rather than on its first button,
 * and leaves the player's keys live behind it, so Space still pauses.
 */
export function QueuePopover({ children }: { children: React.ReactNode }) {
  const current = useCurrentTrack();
  const upcoming = useUpcoming();
  const { clearUpcoming } = usePlayerActions();
  const contentRef = useRef<HTMLDivElement>(null);

  return (
    <Popover>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent
        ref={contentRef}
        initialFocus={contentRef}
        modalScope={false}
        aria-label={"Up next"}
        align={"end"}
        side={"top"}
        className={"w-80 p-0"}
      >
        <div
          className={
            "flex items-center justify-between border-b border-rule px-3 py-2"
          }
        >
          <span className={cn(LABEL, "text-ink-soft")}>
            Up next{" "}
            <span className={"font-mono tabular-nums"}>
              ({upcoming.length})
            </span>
          </span>
          <Button
            variant={"ghost"}
            size={"xs"}
            onClick={clearUpcoming}
            disabled={upcoming.length === 0}
          >
            Clear
          </Button>
        </div>
        <div className={"max-h-80 overflow-y-auto"}>
          {current && <CurrentTrackRow track={current} />}
          {upcoming.length > 0 ? (
            <div className={"py-1"}>
              <QueueList size={"card"} />
            </div>
          ) : (
            <QueueEmpty className={"px-3 py-5"} />
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
