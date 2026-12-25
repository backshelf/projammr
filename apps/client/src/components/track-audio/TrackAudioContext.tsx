"use client";

import { useCommentBackend } from "@/components/comments/comment-backend";
import { readDraft, writeDraft } from "@/components/comments/comment-drafts";
import { hearsCompared } from "@/components/music-player/audible-side";
import {
  useCompare,
  useCurrentAssetId,
} from "@/components/music-player/player-hooks";
import { useCommentThread } from "@/components/track-audio/AudioCommentSection";
import { COMMENT_PARAM } from "@/lib/comment-href";
import type {
  ActionError,
  CommentWithReplies,
  TrackAudioWithAsset,
} from "@workspace/api/api";
import type { CommentMark } from "@workspace/ui/components/waveform";
import {
  createContext,
  type PropsWithChildren,
  type RefObject,
  use,
  useCallback,
  useMemo,
  useRef,
  useState,
} from "react";
import { useSearchParams } from "next/navigation";

type TrackAudioContextValue = {
  audios: TrackAudioWithAsset[];
  primaryAudio: TrackAudioWithAsset | null;
  /** The version the page is on, which a comparison started here plays as A. */
  picked: TrackAudioWithAsset | null;
  /**
   * The version the page shows: `picked`, or the one it is compared against
   * while that is the side being heard. Everything that names, draws or
   * comments on a version reads this.
   */
  selected: TrackAudioWithAsset | null;
  selectedAudioId: number;
  setSelectedAudioId: (id: number) => void;
  comments: CommentWithReplies[];
  commentsLoading: boolean;
  commentsError: ActionError | null;
  reloadComments: () => void;
  commentMarks: CommentMark[];
  registerScrollTarget: (id: number, node: HTMLDivElement | null) => void;
  scrollToComment: (id: number) => void;
  commentsOpen: boolean;
  setCommentsOpen: (open: boolean) => void;
  /** The comment on a version a link led here for, or null. */
  linkedCommentId: number | null;
  /** Opens the selected version's composer, about `positionMs` when given. */
  compose: (positionMs?: number) => void;
  /** The open panel's composer. */
  composerRef: RefObject<HTMLTextAreaElement | null>;
  /** Whether the panel is opening for its composer, which then takes the focus. */
  composingRef: RefObject<boolean>;
};

const TrackAudioContext = createContext<TrackAudioContextValue | null>(null);

export const useTrackAudio = () => {
  const value = use(TrackAudioContext);
  if (!value)
    throw new Error("Track audio components require a TrackAudioProvider");
  return value;
};

/**
 * The waveform and the comment panel sit in different parts of the track page
 * but share a selected version, its threads and the panel's open state, so that
 * state lives here rather than in either of them.
 */
export function TrackAudioProvider({
  audios,
  primaryAudio,
  children,
}: PropsWithChildren<{
  audios: TrackAudioWithAsset[];
  primaryAudio: TrackAudioWithAsset | null;
}>) {
  const searchParams = useSearchParams();
  const requestedVersionParam = searchParams?.get("version") ?? null;
  const requestedCommentParam = searchParams?.get(COMMENT_PARAM) ?? null;
  const requestedVersion = Number(requestedVersionParam);
  const requestedCommentId = Number(requestedCommentParam);
  const initialAudio =
    Number.isInteger(requestedVersion) && requestedVersion > 0
      ? (audios.find((audio) => audio.version === requestedVersion) ??
        primaryAudio)
      : primaryAudio;

  const [selectedAudioId, setSelectedAudioId] = useState(initialAudio?.id ?? 0);
  const [commentsOpen, setCommentsOpen] = useState(
    () => Number.isInteger(requestedCommentId) && requestedCommentId > 0
  );

  // Sync external URL query updates (?version= / ?comment= via deep links or
  // browser Back/Forward) after initial mount without clobbering local picks
  // when search params stay unchanged.
  const [syncedParams, setSyncedParams] = useState({
    version: requestedVersionParam,
    comment: requestedCommentParam,
  });
  if (
    syncedParams.version !== requestedVersionParam ||
    syncedParams.comment !== requestedCommentParam
  ) {
    const versionChanged = syncedParams.version !== requestedVersionParam;
    const commentChanged = syncedParams.comment !== requestedCommentParam;
    setSyncedParams({
      version: requestedVersionParam,
      comment: requestedCommentParam,
    });
    if (versionChanged) {
      const target =
        Number.isInteger(requestedVersion) && requestedVersion > 0
          ? (audios.find((audio) => audio.version === requestedVersion) ??
            primaryAudio)
          : primaryAudio;
      if (target) setSelectedAudioId(target.id);
    }
    if (
      commentChanged &&
      Number.isInteger(requestedCommentId) &&
      requestedCommentId > 0
    ) {
      setCommentsOpen(true);
    }
  }

  const picked =
    audios.find((audio) => audio.id === selectedAudioId) ?? primaryAudio;
  const loadedAssetId = useCurrentAssetId();
  const compare = useCompare();
  const heardId =
    hearsCompared(compare) && loadedAssetId === picked?.assetId
      ? compare?.b.trackAudio?.id
      : undefined;
  const selected = audios.find((audio) => audio.id === heardId) ?? picked;

  const {
    comments,
    loading: commentsLoading,
    error: commentsError,
    reload: reloadComments,
    commentMarks,
    registerScrollTarget,
    scrollToComment,
  } = useCommentThread(selected?.id ?? 0);

  const linkedCommentId =
    Number.isInteger(requestedCommentId) && requestedCommentId > 0
      ? requestedCommentId
      : null;

  const backend = useCommentBackend();
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const composingRef = useRef(false);
  const composeFor = selected?.id;
  const compose = useCallback(
    (positionMs?: number) => {
      if (composeFor === undefined) return;
      if (positionMs !== undefined) {
        const of = { targetType: "track_audio", targetId: composeFor };
        writeDraft(backend, of, { ...readDraft(backend, of), positionMs });
      }
      if (commentsOpen && composerRef.current) {
        composerRef.current.focus();
        return;
      }
      composingRef.current = true;
      setCommentsOpen(true);
    },
    [backend, composeFor, commentsOpen]
  );

  const value = useMemo(
    () => ({
      audios,
      primaryAudio,
      picked,
      selected,
      selectedAudioId,
      setSelectedAudioId,
      comments,
      commentsLoading,
      commentsError,
      reloadComments,
      commentMarks,
      registerScrollTarget,
      scrollToComment,
      commentsOpen,
      setCommentsOpen,
      linkedCommentId,
      compose,
      composerRef,
      composingRef,
    }),
    [
      audios,
      primaryAudio,
      picked,
      selected,
      selectedAudioId,
      comments,
      commentsLoading,
      commentsError,
      reloadComments,
      commentMarks,
      registerScrollTarget,
      scrollToComment,
      commentsOpen,
      linkedCommentId,
      compose,
    ]
  );

  return <TrackAudioContext value={value}>{children}</TrackAudioContext>;
}
