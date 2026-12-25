"use client";

import { useCopyText } from "@/components/copy-text/CopyTextProvider";
import { KEEPS_COMMENTS_OPEN } from "@/components/track-audio/AudioCommentPanel";
import { useTrackAudio } from "@/components/track-audio/TrackAudioContext";
import { timelineRatioFromClientX } from "@/components/track-audio/use-timeline-scrub";
import { WAVE_SURFACE } from "@/components/track/TrackWaveform";
import { versionHref } from "@/lib/comment-href";
import { Link as LinkIcon, Message } from "@backshelf/icons";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from "@workspace/ui/components/context-menu";
import { formatTimecode } from "@workspace/ui/lib/format";
import { type ReactNode, useRef, useState } from "react";

/**
 * The menu on a point of the waveform, by right click, long press or the
 * keyboard's menu key: write about that moment, or copy a link to it. The point
 * is where the pointer went down; from the keyboard it is the playhead.
 */
export function WaveformMenu({
  projectId,
  trackId,
  version,
  durationSeconds,
  offsetSeconds = 0,
  getSeconds,
  children,
}: {
  projectId: number;
  trackId: number;
  version: number;
  /** How long the wave drawn runs. */
  durationSeconds: number;
  /** Added to a time on the wave for the time in `version`, where a comparison
   *  plays that version on the other one's clock. */
  offsetSeconds?: number;
  /** The playhead, as a time in `version`. */
  getSeconds: () => number;
  children: ReactNode;
}) {
  const { compose, composerRef } = useTrackAudio();
  const copyText = useCopyText();
  const [seconds, setSeconds] = useState(0);
  const pressedRef = useRef<number | null>(null);
  /** The press under way opened the menu, so its click is not a seek. */
  const openedRef = useRef(false);
  const composedRef = useRef(false);
  const triggerRef = useRef<HTMLDivElement>(null);

  const pointAt = () => {
    const surface = triggerRef.current?.querySelector(`[${WAVE_SURFACE}]`);
    if (pressedRef.current === null || !surface) return getSeconds();
    const ratio = timelineRatioFromClientX(
      pressedRef.current,
      surface.getBoundingClientRect()
    );
    return Math.max(0, ratio * durationSeconds + offsetSeconds);
  };

  const at = formatTimecode(seconds * 1000);

  return (
    <ContextMenu
      onOpenChange={(open) => {
        if (!open) return;
        openedRef.current = true;
        composedRef.current = false;
        // Links carry whole seconds, so the menu names one.
        setSeconds(Math.floor(pointAt()));
      }}
    >
      <ContextMenuTrigger
        ref={triggerRef}
        onPointerDownCapture={(event) => {
          pressedRef.current = event.clientX;
          openedRef.current = false;
        }}
        onKeyDownCapture={() => {
          pressedRef.current = null;
          openedRef.current = false;
        }}
        onClickCapture={(event) => {
          if (!openedRef.current) return;
          openedRef.current = false;
          event.preventDefault();
          event.stopPropagation();
        }}
      >
        {children}
      </ContextMenuTrigger>
      <ContextMenuContent
        {...KEEPS_COMMENTS_OPEN}
        className="min-w-44"
        finalFocus={() =>
          composedRef.current ? (composerRef.current ?? false) : true
        }
      >
        <ContextMenuItem
          onSelect={() => {
            composedRef.current = true;
            compose(seconds * 1000);
          }}
        >
          <Message aria-hidden />
          Comment at {at}
        </ContextMenuItem>
        <ContextMenuItem
          onSelect={() =>
            void copyText(
              new URL(
                versionHref(projectId, trackId, version, seconds * 1000),
                window.location.origin
              ).toString(),
              { success: "Link copied" }
            )
          }
        >
          <LinkIcon aria-hidden />
          Copy link to {at}
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}
