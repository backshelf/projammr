"use client";

import { useEntityKey } from "@/components/commands/entity-surface";
import { AudioCommentSection } from "@/components/track-audio/AudioCommentSection";
import { useTrackAudio } from "@/components/track-audio/TrackAudioContext";
import { VersionBadge } from "@/components/track-audio/VersionBadge";
import {
  AUDIO_PILL,
  isAllResolved,
  versionCommentsLabel,
} from "@/components/track-audio/audio-ui";
import { Check, Message } from "@backshelf/icons";
import { pluralizeCount } from "@workspace/session-diff/format";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@workspace/ui/components/popover";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@workspace/ui/components/sheet";
import { useIsMobile } from "@workspace/ui/hooks/use-mobile";
import { cn } from "@workspace/ui/lib/utils";
import { useRef } from "react";

/**
 * The comment threads for the selected audio version, in a popover anchored to
 * the audio block. Threads belong to one version, so the header names it; a
 * marker click on the waveform opens the popover and scrolls to that thread.
 */
export function AudioCommentPanel({
  onSeek,
}: {
  /** Follows a timecoded comment, starting playback if this version is not loaded yet. */
  onSeek?: (positionMs: number) => void;
} = {}) {
  const {
    selected,
    comments,
    commentsLoading,
    commentsError,
    reloadComments,
    registerScrollTarget,
    commentsOpen,
    setCommentsOpen,
  } = useTrackAudio();

  const isMobile = useIsMobile();
  const composerRef = useRef<HTMLTextAreaElement>(null);
  // Set by the `c` key alone, so the popover it opens starts with the composer
  // focused while a click on the pill keeps the popover's own focus.
  const focusComposerRef = useRef(false);

  useEntityKey(
    "comment",
    () => {
      if (commentsOpen) {
        composerRef.current?.focus();
        return;
      }
      focusComposerRef.current = true;
      setCommentsOpen(true);
    },
    selected != null
  );

  if (!selected) return null;

  const visibleComments = commentsLoading || commentsError ? [] : comments;
  const resolvedCount = visibleComments.filter(
    (comment) => comment.resolvedAt != null
  ).length;
  const allResolved = isAllResolved(visibleComments.length, resolvedCount);
  const label = versionCommentsLabel(
    visibleComments.length,
    selected.version,
    resolvedCount
  );
  const pillText =
    visibleComments.length === 0
      ? "Comments"
      : allResolved
        ? `${resolvedCount} resolved`
        : pluralizeCount(visibleComments.length, "comment");

  const handleOpenChange = (open: boolean) => {
    if (!open) focusComposerRef.current = false;
    setCommentsOpen(open);
  };

  const trigger = (
    <button
      type="button"
      aria-label={label}
      className={cn(AUDIO_PILL, allResolved && "border-rule")}
    >
      {allResolved ? <Check aria-hidden /> : <Message aria-hidden />}
      {pillText}
    </button>
  );

  const headerContent = (
    <>
      <VersionBadge version={selected.version} active />
      <span className="font-sub text-micro tracking-[0.1em] text-ink-soft uppercase">
        {allResolved ? label : "Comments on this version"}
      </span>
      {visibleComments.length > 0 && !allResolved && (
        <span className="ml-auto text-micro text-ink-soft">
          {visibleComments.length}
        </span>
      )}
    </>
  );

  const body = (
    <AudioCommentSection
      composerRef={composerRef}
      trackAudioId={selected.id}
      assetId={selected.assetId}
      comments={commentsError ?? comments}
      loading={commentsLoading}
      onRetry={reloadComments}
      errorLabel={`Failed to load v${selected.version} mix notes`}
      onCommentsChange={reloadComments}
      registerScrollTarget={registerScrollTarget}
      onSeek={onSeek}
    />
  );

  if (isMobile) {
    return (
      <Sheet open={commentsOpen} onOpenChange={handleOpenChange}>
        <SheetTrigger asChild>{trigger}</SheetTrigger>
        <SheetContent
          side="bottom"
          aria-label={label}
          initialFocus={() =>
            focusComposerRef.current ? (composerRef.current ?? true) : true
          }
          className="max-h-[55dvh] gap-0 overflow-hidden p-0"
        >
          <SheetHeader className="shrink-0 gap-0 border-b border-rule px-4 pt-3 pb-2.5">
            <SheetTitle className="sr-only">{label}</SheetTitle>
            <div className="flex items-center gap-2 pr-8">{headerContent}</div>
          </SheetHeader>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3.5 px-4 pb-4 text-left">
            {body}
          </div>
        </SheetContent>
      </Sheet>
    );
  }

  return (
    <Popover open={commentsOpen} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent
        align="end"
        aria-label={label}
        initialFocus={() =>
          focusComposerRef.current ? (composerRef.current ?? true) : true
        }
        className="max-h-96 w-[min(26rem,calc(100vw-3rem))] overflow-y-auto p-3.5 px-4 pb-4 text-left"
      >
        <div className="mb-1 flex items-center gap-2 border-b border-rule pb-2.5">
          {headerContent}
        </div>
        {body}
      </PopoverContent>
    </Popover>
  );
}
