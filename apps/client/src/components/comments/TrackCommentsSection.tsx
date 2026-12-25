"use client";

import CommentCompose from "@/components/comments/CommentCompose";
import CommentList, {
  CommentErrorBanner,
} from "@/components/comments/CommentList";
import { usePinnedPlayhead } from "@/components/comments/use-pinned-playhead";
import { trackAudioToPlayable } from "@/components/music-player/play-track";
import {
  useHeardOffset,
  useHeardTrack,
  usePlayerActions,
} from "@/components/music-player/player-hooks";
import { useTrackAudio } from "@/components/track-audio/TrackAudioContext";
import type { ActionError, CommentWithReplies } from "@workspace/api/api";
import { isActionError } from "@workspace/api/lib/action-result";
import { Arrive } from "@workspace/ui/components/layout/arrive";
import { EmptySection } from "@workspace/ui/components/layout/empty-section";
import { SectionHead } from "@workspace/ui/components/layout/section-head";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@workspace/ui/components/tabs";
import { useCallback, useMemo, useState } from "react";

type CommentTab = "all" | "mix" | "general";

function TabCount({ count }: { count: number }) {
  return (
    <span className="text-micro text-ink-faint tabular-nums">{count}</span>
  );
}

/**
 * Unified Track COMMENTS section in the page body: shows `All`, `vN Mix notes`
 * (for whichever audio version is currently selected in `TrackAudioProvider`),
 * and `General` (song-level) threads in one place.
 */
export function TrackCommentsSection({
  trackId,
  trackTitle,
  artists,
  generalComments,
}: {
  trackId: number;
  trackTitle: string;
  artists: string[];
  generalComments: CommentWithReplies[] | ActionError;
}) {
  const {
    selected,
    comments: mixComments,
    commentsLoading,
    commentsError,
    reloadComments,
  } = useTrackAudio();
  const { playAt, seek } = usePlayerActions();
  const heard = useHeardTrack();
  const offset = useHeardOffset();

  const [tab, setTab] = useState<CommentTab>("all");

  const isLoaded = selected != null && heard?.asset.id === selected.assetId;
  const selectedId = selected?.id ?? 0;
  const {
    pinned,
    composePosition,
    capturePosition,
    togglePinned: handleTogglePinned,
    pinNow,
  } = usePinnedPlayhead(selectedId, isLoaded);

  const playable = useMemo(
    () =>
      selected
        ? trackAudioToPlayable(
            {
              trackId,
              title: trackTitle,
              artists,
            },
            selected
          )
        : null,
    [selected, trackId, trackTitle, artists]
  );

  const handleSeek = useCallback(
    (positionMs: number) => {
      const at = positionMs / 1000;
      if (isLoaded) seek(Math.max(0, at - offset));
      else if (playable) playAt(playable, at);
    },
    [isLoaded, seek, offset, playable, playAt]
  );

  const generalList = useMemo(
    () => (isActionError(generalComments) ? [] : generalComments),
    [generalComments]
  );

  const allComments = useMemo(
    () =>
      [...mixComments, ...generalList].sort(
        (a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt)
      ),
    [mixComments, generalList]
  );

  if (!selected) {
    return (
      <EmptySection
        label={"COMMENTS"}
        empty={!isActionError(generalComments) && generalList.length === 0}
        add={"Comment"}
      >
        <section>
          <SectionHead
            count={
              isActionError(generalComments) ? undefined : generalList.length
            }
            prominence={"primary"}
          >
            COMMENTS
          </SectionHead>
          <Arrive>
            <CommentList comments={generalComments} />
          </Arrive>
          <CommentCompose entityType="track" entityId={trackId} />
        </section>
      </EmptySection>
    );
  }

  const generalError = isActionError(generalComments);
  const mixPending = Boolean(commentsLoading);
  const mixFailed = commentsError != null;
  const mixErrorLabel = `Failed to load v${selected.version} mix notes`;

  const totalCount = generalList.length + mixComments.length;
  const showMixCount = !mixPending && !mixFailed;
  const showAllCount = !generalError && showMixCount;
  const empty = !generalError && !mixPending && !mixFailed && totalCount === 0;

  return (
    <EmptySection label={"COMMENTS"} empty={empty} add={"Comment"}>
      <section>
        <SectionHead
          count={showAllCount ? totalCount : undefined}
          prominence={"primary"}
        >
          COMMENTS
        </SectionHead>
        <Tabs value={tab} onValueChange={(next) => setTab(next as CommentTab)}>
          <TabsList
            variant="line"
            className="mb-3.5 max-w-full overflow-x-auto"
          >
            <TabsTrigger value="all">
              <span>All</span>
              {showAllCount && <TabCount count={totalCount} />}
            </TabsTrigger>
            <TabsTrigger value="mix">
              <span>v{selected.version} Mix notes</span>
              {showMixCount && <TabCount count={mixComments.length} />}
            </TabsTrigger>
            <TabsTrigger value="general">
              <span>General</span>
              {!generalError && <TabCount count={generalList.length} />}
            </TabsTrigger>
          </TabsList>

          <TabsContent value="all">
            <Arrive>
              {mixFailed && (
                <CommentErrorBanner
                  error={commentsError}
                  label={mixErrorLabel}
                  onRetry={reloadComments}
                  className="mb-4"
                />
              )}
              {generalError ? (
                <CommentList comments={generalComments} />
              ) : mixFailed && generalList.length === 0 ? null : (
                <CommentList
                  comments={mixFailed ? generalList : allComments}
                  loading={mixPending && generalList.length === 0}
                  onSeek={handleSeek}
                  onChange={reloadComments}
                />
              )}
            </Arrive>
            <CommentCompose entityType="track" entityId={trackId} />
          </TabsContent>

          <TabsContent value="mix">
            <Arrive>
              <CommentList
                comments={commentsError ?? mixComments}
                loading={mixPending}
                onRetry={reloadComments}
                errorLabel={mixErrorLabel}
                onSeek={handleSeek}
                onChange={reloadComments}
              />
            </Arrive>
            <CommentCompose
              entityType="track_audio"
              entityId={selected.id}
              positionMs={pinned ? composePosition : null}
              onTogglePinned={isLoaded ? handleTogglePinned : undefined}
              onComposeStart={isLoaded && pinned ? capturePosition : undefined}
              onStampNow={isLoaded ? pinNow : undefined}
              onPosted={reloadComments}
            />
          </TabsContent>

          <TabsContent value="general">
            <Arrive>
              <CommentList comments={generalComments} />
            </Arrive>
            <CommentCompose entityType="track" entityId={trackId} />
          </TabsContent>
        </Tabs>
      </section>
    </EmptySection>
  );
}
