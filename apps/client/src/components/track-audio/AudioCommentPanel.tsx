"use client";

import { useEntityKey } from "@/components/commands/entity-surface";
import { useDraftedTargets } from "@/components/comments/comment-drafts";
import { AudioCommentSection } from "@/components/track-audio/AudioCommentSection";
import { useTrackAudio } from "@/components/track-audio/TrackAudioContext";
import { VersionBadge } from "@workspace/ui/components/version-badge";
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
 * Marks a part of the page that is used while writing a comment: pressing it
 * leaves the comment panel open.
 */
export const KEEPS_COMMENTS_OPEN = { "data-keeps-comments-open": "" };

const keepsCommentsOpen = (node: EventTarget | null) =>
  node instanceof Element &&
  node.closest("[data-keeps-comments-open]") !== null;

/**
 * The comment threads for the selected audio version, in a popover anchored to
 * the audio block. Threads belong to one version, so the header names it; a
 * marker click on the waveform opens the popover and scrolls to that thread.
 */
export function AudioCommentPanel({
  trackId,
  onSeek,
  onSelectVersion,
}: {
  trackId: number;
  /** Follows a timecoded comment, starting playback if this version is not loaded yet. */
  onSeek?: (positionMs: number) => void;
  /** Shows another version, for the comments that are waiting on it. */
  onSelectVersion: (trackAudioId: number) => void;
}) {
  const {
    audios,
    selected,
    comments,
    commentsLoading,
    commentsError,
    reloadComments,
    registerScrollTarget,
    commentsOpen,
    setCommentsOpen,
    linkedCommentId,
    compose,
    composerRef,
    composingRef,
  } = useTrackAudio();

  const isMobile = useIsMobile();
  const headingRef = useRef<HTMLDivElement>(null);
  const otherVersions = audios.filter((audio) => audio.id !== selected?.id);
  const drafted = useDraftedTargets(
    "track_audio",
    otherVersions.map((audio) => audio.id)
  );

  useEntityKey("comment", () => compose(), selected != null);

  if (!selected) return null;

  const visibleComments = commentsLoading || commentsError ? [] : comments;
  const resolvedCount = visibleComments.filter(
    (comment) => comment.resolvedAt != null
  ).length;
  const allResolved = isAllResolved(visibleComments.length, resolvedCount);
  const unreadCount = visibleComments
    .flatMap((comment) => [comment, ...(comment.replies ?? [])])
    .filter((comment) => comment.unread).length;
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
  const unreadText = unreadCount > 0 ? `${unreadCount} new` : null;

  const handleOpenChange = (open: boolean) => {
    if (!open) composingRef.current = false;
    setCommentsOpen(open);
  };

  // Opening to read lands on the heading: a focused field would raise a phone's
  // keyboard over the threads and take the player's time before anyone wrote.
  const initialFocus = () =>
    composingRef.current ? (composerRef.current ?? true) : headingRef.current;

  const waiting = otherVersions
    .filter((audio) => (audio.openComments ?? 0) > 0)
    .sort((a, b) => b.version - a.version);

  const trigger = (
    <button
      type="button"
      // Opens with what the pill shows, so it can be asked for by voice.
      aria-label={[pillText, unreadText, `on v${selected.version}`]
        .filter(Boolean)
        .join(" ")}
      className={cn(AUDIO_PILL, allResolved && "border-rule")}
    >
      {allResolved ? <Check aria-hidden /> : <Message aria-hidden />}
      {pillText}
      {unreadText && (
        <>
          {" "}
          <span className="text-art">{unreadText}</span>
        </>
      )}
    </button>
  );

  const headerContent = (
    <div
      ref={headingRef}
      tabIndex={-1}
      className="flex min-w-0 flex-1 items-center gap-2 outline-none"
    >
      <VersionBadge version={selected.version} active />
      <span className="font-sub text-micro tracking-[0.1em] text-ink-soft uppercase">
        {allResolved ? label : "Comments on this version"}
      </span>
      {visibleComments.length > 0 && !allResolved && (
        <span className="ml-auto text-micro text-ink-soft">
          {visibleComments.length}
        </span>
      )}
    </div>
  );

  const versionLink = (audio: (typeof audios)[number], text: string) => (
    <button
      key={audio.id}
      type="button"
      onClick={() => onSelectVersion(audio.id)}
      className="cursor-pointer text-ink underline decoration-rule underline-offset-4 motion-ink hover:decoration-ink-soft focus-visible:focus-ring coarse:min-h-11"
    >
      {text}
    </button>
  );

  const elsewhere = (drafted.length > 0 || waiting.length > 0) && (
    <div className="mt-3 flex flex-col gap-1 border-t border-rule pt-2.5 text-micro text-ink-soft">
      {drafted.length > 0 && (
        <p className="flex flex-wrap items-center gap-x-2.5">
          Not posted yet:
          {otherVersions
            .filter((audio) => drafted.includes(audio.id))
            .map((audio) =>
              versionLink(audio, `your comment on v${audio.version}`)
            )}
        </p>
      )}
      {waiting.length > 0 && (
        <p className="flex flex-wrap items-center gap-x-2.5">
          Open on other versions:
          {waiting.map((audio) =>
            versionLink(audio, `${audio.openComments} on v${audio.version}`)
          )}
        </p>
      )}
    </div>
  );

  const body = (
    <>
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
        composerBelow={isMobile}
        durationMs={selected.durationMs}
        place={{ trackId, version: selected.version }}
        linkedId={linkedCommentId}
      />
      {elsewhere}
    </>
  );

  if (isMobile) {
    return (
      <Sheet open={commentsOpen} onOpenChange={handleOpenChange}>
        <SheetTrigger asChild>{trigger}</SheetTrigger>
        <SheetContent
          side="bottom"
          aria-label={label}
          initialFocus={initialFocus}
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
    <Popover
      open={commentsOpen}
      onOpenChange={(open, details) => {
        const { event } = details;
        const to =
          details.reason === "focus-out" && event instanceof FocusEvent
            ? event.relatedTarget
            : event.target;
        if (!open && keepsCommentsOpen(to)) {
          details.cancel();
          return;
        }
        handleOpenChange(open);
      }}
    >
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent
        align="end"
        aria-label={label}
        initialFocus={initialFocus}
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
