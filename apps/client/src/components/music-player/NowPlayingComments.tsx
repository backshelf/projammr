"use client";

import CommentCompose from "@/components/comments/CommentCompose";
import CommentList from "@/components/comments/CommentList";
import { Stamp } from "@/components/comments/compose-ui";
import { usePinnedPlayhead } from "@/components/comments/use-pinned-playhead";
import {
  useHeardOffset,
  usePlayerActions,
  useProgressFrames,
  writeText,
} from "@/components/music-player/player-hooks";
import type { MusicPlayerTrack } from "@/components/music-player/types";
import type { useCommentThread } from "@/components/track-audio/AudioCommentSection";
import { VersionBadge } from "@/components/track-audio/VersionBadge";
import { Clock } from "@backshelf/icons";
import { formatTimecode } from "@workspace/ui/lib/format";
import { LABEL } from "@workspace/ui/lib/shell";
import { cn } from "@workspace/ui/lib/utils";
import { useCallback, useLayoutEffect, useRef, type RefObject } from "react";

type CommentThread = ReturnType<typeof useCommentThread>;

/**
 * Version comments inside NowPlaying: lets a listener read the playing
 * version's threads, tap any timestamp to seek without leaving the sheet, and
 * stamp a new timecoded note at the current playhead in one tap.
 */
export function NowPlayingComments({
  current,
  thread,
  compactKeyboard = false,
  stampActionRef,
}: {
  current: MusicPlayerTrack & {
    trackAudio: NonNullable<MusicPlayerTrack["trackAudio"]>;
  };
  thread: CommentThread;
  /** Hide the sub-header row while the compact keyboard mini-bar owns stamping. */
  compactKeyboard?: boolean;
  /** Registers the one-tap stamp action so the keyboard mini-bar can invoke it. */
  stampActionRef?: RefObject<(() => void) | null>;
}) {
  const { seek } = usePlayerActions();
  const offset = useHeardOffset();
  const { trackAudio } = current;
  const { comments, loading, error, reload, registerScrollTarget } = thread;
  const visibleCount = !loading && !error ? comments.length : 0;

  const composerRef = useRef<HTMLTextAreaElement>(null);
  const stampTimeRef = useRef<HTMLSpanElement>(null);

  const {
    pinned,
    composePosition,
    capturePosition,
    togglePinned: handleTogglePinned,
    pinNow,
  } = usePinnedPlayhead(trackAudio.id, true);

  useProgressFrames((seconds) => {
    writeText(
      stampTimeRef.current,
      formatTimecode(Math.max(0, Math.round((seconds + offset) * 1000)))
    );
  }, !compactKeyboard);

  const handleStampNow = useCallback(() => {
    pinNow();
    composerRef.current?.focus();
  }, [pinNow]);

  useLayoutEffect(() => {
    if (!stampActionRef) return;
    stampActionRef.current = handleStampNow;
    return () => {
      stampActionRef.current = null;
    };
  }, [stampActionRef, handleStampNow]);

  const handleSeek = useCallback(
    (positionMs: number) => {
      seek(Math.max(0, positionMs / 1000 - offset));
    },
    [seek, offset]
  );

  return (
    // Comments scroll vertically inside the sheet, so keep pointers on the
    // pane instead of handing them to Base UI's swipe-to-dismiss gesture.
    <div
      className={"flex min-h-0 flex-1 flex-col gap-2"}
      data-base-ui-swipe-ignore
    >
      {!compactKeyboard && (
        <div className={"flex shrink-0 items-center justify-between gap-2"}>
          <div className={"flex min-w-0 items-center gap-2"}>
            <VersionBadge version={trackAudio.version} active />
            <span className={cn(LABEL, "truncate text-ink-soft")}>
              {visibleCount > 0 ? `Comments (${visibleCount})` : "Comments"}
            </span>
          </div>
          <Stamp
            onClick={handleStampNow}
            className={"shrink-0 coarse:min-h-11 coarse:px-3"}
          >
            <Clock aria-hidden />
            <span>
              Stamp at{" "}
              <span ref={stampTimeRef} className={"tabular-nums"}>
                0:00
              </span>
            </span>
          </Stamp>
        </div>
      )}

      <div
        data-slot={"now-playing-comments-scroll"}
        className={cn(
          "min-h-0 flex-1 overflow-y-auto overscroll-contain",
          compactKeyboard && "py-3"
        )}
      >
        <div className={"mb-3 [&>div]:mt-0"}>
          <CommentCompose
            entityType={"track_audio"}
            entityId={trackAudio.id}
            inputRef={composerRef}
            positionMs={pinned ? composePosition : null}
            onTogglePinned={handleTogglePinned}
            onComposeStart={pinned ? capturePosition : undefined}
            onStampNow={pinNow}
            onPosted={reload}
          />
        </div>
        <CommentList
          comments={error ?? comments}
          loading={loading}
          onRetry={reload}
          errorLabel={`Failed to load v${trackAudio.version} comments`}
          onSeek={handleSeek}
          onChange={reload}
          registerItem={registerScrollTarget}
        />
      </div>
    </div>
  );
}
