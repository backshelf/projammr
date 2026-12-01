"use client";

import CommentCompose from "@/components/comments/CommentCompose";
import CommentList from "@/components/comments/CommentList";
import { Stamp } from "@/components/comments/compose-ui";
import {
  useMusicPlayerStore,
  usePlayerActions,
  useProgressFrames,
  writeText,
} from "@/components/music-player/player-hooks";
import type { MusicPlayerTrack } from "@/components/music-player/types";
import type { useCommentThread } from "@/components/track-audio/AudioCommentSection";
import { VersionBadge } from "@/components/track-audio/VersionBadge";
import { useShellPolicy } from "@/lib/policies/provider";
import { Clock } from "@backshelf/icons";
import { formatTimecode } from "@workspace/ui/lib/format";
import { LABEL } from "@workspace/ui/lib/shell";
import { cn } from "@workspace/ui/lib/utils";
import { useCallback, useRef, useState } from "react";

type CommentThread = ReturnType<typeof useCommentThread>;

/**
 * Version comments inside NowPlaying: lets a listener read the playing
 * version's threads, tap any timestamp to seek without leaving the sheet, and
 * stamp a new timecoded note at the current playhead in one tap.
 */
export function NowPlayingComments({
  current,
  thread,
}: {
  current: MusicPlayerTrack & {
    trackAudio: NonNullable<MusicPlayerTrack["trackAudio"]>;
  };
  thread: CommentThread;
}) {
  const store = useMusicPlayerStore();
  const { seek } = usePlayerActions();
  const { audioCommentPinned } = useShellPolicy();
  const { trackAudio } = current;
  const { comments, reload, registerScrollTarget } = thread;

  const composerRef = useRef<HTMLTextAreaElement>(null);
  const stampTimeRef = useRef<HTMLSpanElement>(null);

  const [pinned, setPinned] = useState(audioCommentPinned);
  const [composePosition, setComposePosition] = useState(() =>
    Math.round(store.getProgress() * 1000)
  );
  const [pinnedFor, setPinnedFor] = useState(trackAudio.id);
  if (pinnedFor !== trackAudio.id) {
    setPinnedFor(trackAudio.id);
    setPinned(audioCommentPinned);
    setComposePosition(Math.round(store.getProgress() * 1000));
  }

  useProgressFrames((seconds) => {
    writeText(stampTimeRef.current, formatTimecode(Math.round(seconds * 1000)));
  });

  const capturePosition = useCallback(() => {
    setComposePosition(Math.round(store.getProgress() * 1000));
  }, [store]);

  const handleStampNow = () => {
    capturePosition();
    setPinned(true);
    composerRef.current?.focus();
  };

  const handleTogglePinned = () => {
    if (!pinned) capturePosition();
    setPinned((value) => !value);
  };

  const handleSeek = useCallback(
    (positionMs: number) => {
      seek(positionMs / 1000);
    },
    [seek]
  );

  return (
    // Comments scroll vertically inside the sheet, so keep pointers on the
    // pane instead of handing them to Base UI's swipe-to-dismiss gesture.
    <div
      className={"flex min-h-0 flex-1 flex-col gap-2"}
      data-base-ui-swipe-ignore
    >
      <div className={"flex shrink-0 items-center justify-between gap-2"}>
        <div className={"flex min-w-0 items-center gap-2"}>
          <VersionBadge version={trackAudio.version} active />
          <span className={cn(LABEL, "truncate text-ink-soft")}>
            {comments.length > 0 ? `Comments (${comments.length})` : "Comments"}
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

      <div className={"min-h-0 flex-1 overflow-y-auto overscroll-contain"}>
        <div className={"mb-3 [&>div]:mt-0"}>
          <CommentCompose
            entityType={"track_audio"}
            entityId={trackAudio.id}
            inputRef={composerRef}
            positionMs={pinned ? composePosition : null}
            onTogglePinned={handleTogglePinned}
            onComposeStart={pinned ? capturePosition : undefined}
            onPosted={reload}
          />
        </div>
        <CommentList
          comments={comments}
          onSeek={handleSeek}
          onChange={reload}
          registerItem={registerScrollTarget}
        />
      </div>
    </div>
  );
}
