"use client";

import CommentCompose from "@/components/comments/CommentCompose";
import CommentList from "@/components/comments/CommentList";
import { useCommentDraft } from "@/components/comments/comment-drafts";
import { useComposeTime } from "@/components/comments/use-compose-time";
import {
  useHeardOffset,
  useDuration,
  usePlayerActions,
} from "@/components/music-player/player-hooks";
import type { MusicPlayerTrack } from "@/components/music-player/types";
import {
  type useCommentThread,
  useVersionCommentHref,
} from "@/components/track-audio/AudioCommentSection";
import { VersionBadge } from "@workspace/ui/components/version-badge";
import { LABEL } from "@workspace/ui/lib/shell";
import { cn } from "@workspace/ui/lib/utils";
import { useCallback, useLayoutEffect, useRef, type RefObject } from "react";

type CommentThread = ReturnType<typeof useCommentThread>;

/**
 * Version comments inside NowPlaying: lets a listener read the playing
 * version's threads, tap any timestamp to seek without leaving the sheet, and
 * write about the moment that is playing.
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
  /** Hide the sub-header row while the compact keyboard mini-bar takes its place. */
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
  const duration = useDuration();
  const time = useComposeTime(
    current.asset.id,
    duration > 0 ? duration * 1000 : null
  );
  const { change } = useCommentDraft({
    targetType: "track_audio",
    targetId: trackAudio.id,
  });
  const hrefOf = useVersionCommentHref(
    current.ownerType === "track"
      ? { trackId: current.ownerId, version: trackAudio.version }
      : undefined
  );

  const handleStampNow = useCallback(() => {
    change({ positionMs: time.now() });
    composerRef.current?.focus();
  }, [change, time]);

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
        <div className={"flex min-w-0 shrink-0 items-center gap-2"}>
          <VersionBadge version={trackAudio.version} active />
          <span className={cn(LABEL, "truncate text-ink-soft")}>
            {visibleCount > 0 ? `Comments (${visibleCount})` : "Comments"}
          </span>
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
            time={time}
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
          hrefOf={hrefOf}
        />
      </div>
    </div>
  );
}
