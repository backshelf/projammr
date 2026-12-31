"use client";

import CommentCompose from "@/components/comments/CommentCompose";
import { useCommentBackend } from "@/components/comments/comment-backend";
import {
  audioCommentStore,
  commentStoreKey,
} from "@/components/comments/comment-store";
import { readDraft, writeDraft } from "@/components/comments/comment-drafts";
import CommentList, {
  CommentErrorBanner,
} from "@/components/comments/CommentList";
import {
  TargetCommentList,
  useLinkedComment,
} from "@/components/comments/TargetCommentList";
import { useComposeTime } from "@/components/comments/use-compose-time";
import { trackAudioToPlayable } from "@/components/music-player/play-track";
import {
  useHeardOffset,
  useHeardTrack,
  usePlayerActions,
} from "@/components/music-player/player-hooks";
import { useTrackAudio } from "@/components/track-audio/TrackAudioContext";
import { VersionBadge } from "@workspace/ui/components/version-badge";
import { commentHref } from "@/lib/comment-href";
import type {
  ActionError,
  CommentWithReplies,
  CommentWithUser,
  TrackAudioWithAsset,
} from "@workspace/api/api";
import { isActionError } from "@workspace/api/lib/action-result";
import { Arrive } from "@workspace/ui/components/layout/arrive";
import { EmptySection } from "@workspace/ui/components/layout/empty-section";
import { SectionHead } from "@workspace/ui/components/layout/section-head";
import { SegmentedPill } from "@workspace/ui/components/segmented-pill";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@workspace/ui/components/tabs";
import { useCallback, useMemo, useRef, useState } from "react";

type CommentTab = "all" | "mix" | "general";

function TabCount({ count }: { count: number }) {
  return (
    <span className="text-micro text-ink-faint tabular-nums">{count}</span>
  );
}

const byAge = (a: CommentWithReplies, b: CommentWithReplies) =>
  Date.parse(a.createdAt) - Date.parse(b.createdAt);

type AnyComment = CommentWithReplies | CommentWithUser;

/** Where a comment on All goes: the version being shown, or the song. */
type Destination = "version" | "song";

/**
 * Unified Track COMMENTS section in the page body: `All` is every thread on the
 * song and on each version of it, `vN Mix notes` those on whichever version is
 * selected in `TrackAudioProvider`, and `General` those on the song. The
 * selected version's threads are the live ones the comment panel shows.
 */
export function TrackCommentsSection({
  trackId,
  trackTitle,
  artists,
  trackComments,
}: {
  trackId: number;
  trackTitle: string;
  artists: string[];
  /** Threads on the song and on every version of it. */
  trackComments: CommentWithReplies[] | ActionError;
}) {
  const {
    audios,
    selected,
    setSelectedAudioId,
    comments: mixComments,
    commentsLoading,
    commentsError,
    reloadComments,
    linkedCommentId,
  } = useTrackAudio();
  const { playAt, seek } = usePlayerActions();
  const backend = useCommentBackend();
  const linkedSongComment = useLinkedComment("track");
  const heardAssetId = useHeardTrack()?.asset.id;
  const offset = useHeardOffset();

  const [tab, setTab] = useState<CommentTab>("all");
  const [destination, setDestination] = useState<Destination>("version");
  const heldTimeRef = useRef<{ id: number; positionMs?: number | null }>(null);

  const selectedId = selected?.id ?? 0;
  const time = useComposeTime(selected?.assetId ?? 0, selected?.durationMs);

  const audioOf = useCallback(
    (comment: AnyComment): TrackAudioWithAsset | undefined =>
      comment.targetType === "track_audio"
        ? audios.find((audio) => audio.id === comment.targetId)
        : undefined,
    [audios]
  );

  // Following a time plays the version the comment is on, and shows it.
  const handleSeek = useCallback(
    (positionMs: number, comment: AnyComment) => {
      const audio = audioOf(comment);
      if (!audio) return;
      const at = positionMs / 1000;
      if (audio.id !== selectedId) setSelectedAudioId(audio.id);
      if (audio.assetId === heardAssetId) seek(Math.max(0, at - offset));
      else {
        playAt(
          trackAudioToPlayable({ trackId, title: trackTitle, artists }, audio),
          at
        );
      }
    },
    [
      audioOf,
      selectedId,
      setSelectedAudioId,
      heardAssetId,
      seek,
      offset,
      playAt,
      trackId,
      trackTitle,
      artists,
    ]
  );

  // A thread on another version is read from the page here, and from the store
  // wherever that version is shown.
  const handleAllChange = () => {
    reloadComments();
    for (const audio of audios) {
      if (audio.id !== selectedId) {
        audioCommentStore.expire(
          commentStoreKey(backend, audio.id),
          audio.id,
          backend
        );
      }
    }
  };

  const hrefOf = (comment: AnyComment) =>
    commentHref(
      comment.projectId,
      {
        type: "track",
        id: trackId,
        version: audioOf(comment)?.version,
        positionMs: comment.positionMs,
      },
      comment.id
    );

  const failed = isActionError(trackComments);
  const { threads, general, elsewhere } = useMemo(() => {
    const threads = isActionError(trackComments) ? [] : trackComments;
    return {
      threads,
      general: threads.filter((comment) => comment.targetType === "track"),
      elsewhere: threads.filter(
        (comment) =>
          comment.targetType === "track_audio" &&
          comment.targetId !== selectedId
      ),
    };
  }, [trackComments, selectedId]);

  const generalList = (
    <TargetCommentList
      kind="track"
      entityId={trackId}
      comments={failed ? trackComments : general}
    />
  );

  if (!selected) {
    return (
      <EmptySection
        label={"COMMENTS"}
        empty={!failed && general.length === 0}
        add={"Comment"}
      >
        <section>
          <SectionHead
            count={failed ? undefined : general.length}
            prominence={"primary"}
          >
            COMMENTS
          </SectionHead>
          <Arrive>{generalList}</Arrive>
          <CommentCompose entityType="track" entityId={trackId} />
        </section>
      </EmptySection>
    );
  }

  const mixPending = Boolean(commentsLoading);
  const mixFailed = commentsError != null;
  const mixErrorLabel = `Failed to load v${selected.version} mix notes`;

  // Until the version's live threads are in, the page's own copy of them.
  const onSelected =
    mixPending && mixComments.length === 0
      ? threads.filter(
          (comment) =>
            comment.targetType === "track_audio" &&
            comment.targetId === selected.id
        )
      : mixFailed
        ? []
        : mixComments;
  const all = [...elsewhere, ...general, ...onSelected].sort(byAge);
  const totalCount = all.length;
  const showMixCount = !mixPending && !mixFailed;
  const showAllCount = !failed && showMixCount;
  const empty = !failed && !mixPending && !mixFailed && totalCount === 0;

  const composeForVersion = (
    <CommentCompose
      entityType="track_audio"
      entityId={selected.id}
      time={time}
      onPosted={reloadComments}
    />
  );

  const chooseDestination = (next: Destination) => {
    // What is typed goes along, after anything already half written there. The
    // time is a time in the version, so it waits for the comment to come back.
    const version = { targetType: "track_audio", targetId: selected.id };
    const song = { targetType: "track", targetId: trackId };
    const [from, to] = next === "song" ? [version, song] : [song, version];
    const { content } = readDraft(backend, from);
    const held = heldTimeRef.current;
    heldTimeRef.current =
      next === "song"
        ? {
            id: selected.id,
            positionMs: readDraft(backend, version).positionMs,
          }
        : null;
    const positionMs =
      next === "version" && held?.id === selected.id
        ? held.positionMs
        : undefined;
    writeDraft(backend, from, null);
    if (content !== "") {
      const there = readDraft(backend, to);
      writeDraft(backend, to, {
        content: there.content ? `${there.content}\n${content}` : content,
        positionMs: positionMs ?? there.positionMs,
      });
    }
    setDestination(next);
  };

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
              {!failed && <TabCount count={general.length} />}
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
              {failed ? (
                <CommentList comments={trackComments} />
              ) : mixFailed && all.length === 0 ? null : (
                <CommentList
                  comments={all}
                  loading={mixPending && all.length === 0}
                  onSeek={handleSeek}
                  onChange={handleAllChange}
                  hrefOf={hrefOf}
                  linkedId={linkedSongComment ?? linkedCommentId}
                  // The panel over the waveform shows a comment on a version.
                  scrollToLinked={linkedSongComment !== null}
                  tagOf={(comment) => {
                    const audio = audioOf(comment);
                    return audio ? (
                      <VersionBadge
                        version={audio.version}
                        active={audio.id === selected.id}
                      />
                    ) : (
                      <span className="text-micro text-ink-soft">Song</span>
                    );
                  }}
                />
              )}
            </Arrive>
            <CommentCompose
              // One box whichever way the comment goes, so its text and the
              // caret stay put when the destination changes.
              entityType={destination === "version" ? "track_audio" : "track"}
              entityId={destination === "version" ? selected.id : trackId}
              time={destination === "version" ? time : undefined}
              destination={
                <SegmentedPill<Destination>
                  aria-label="What the comment is about"
                  value={destination}
                  onValueChange={chooseDestination}
                  options={[
                    { value: "version", label: `On v${selected.version}` },
                    { value: "song", label: "On the song" },
                  ]}
                />
              }
              onPosted={reloadComments}
            />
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
                hrefOf={hrefOf}
                linkedId={linkedCommentId}
                scrollToLinked={false}
              />
            </Arrive>
            {composeForVersion}
          </TabsContent>

          <TabsContent value="general">
            <Arrive>{generalList}</Arrive>
            <CommentCompose entityType="track" entityId={trackId} />
          </TabsContent>
        </Tabs>
      </section>
    </EmptySection>
  );
}
