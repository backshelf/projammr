"use client";

import { useCommentBackend } from "@/components/comments/comment-backend";
import {
  Compose,
  ComposeField,
  ComposeFoot,
  ComposeHint,
  ComposeInput,
  Stamp,
  StampRefresh,
} from "@/components/comments/compose-ui";
import { useComposeKey } from "@/components/comments/use-compose-key";
import {
  useProgressFrames,
  writeText,
} from "@/components/music-player/player-hooks";
import { formatTimecode } from "@workspace/ui/lib/format";
import { Clock, Repeat } from "@backshelf/icons";
import { isActionError } from "@workspace/api/lib/action-result";
import { useIsApplePlatform } from "@workspace/ui/hooks/use-apple-platform";
import { type Ref, useImperativeHandle, useRef, useState } from "react";
import { toast } from "sonner";

export type CommentEntityType =
  "project" | "collection" | "track" | "session" | "track_audio";

function StampNowButton({
  pinned,
  onStampNow,
}: {
  pinned: boolean;
  onStampNow: () => void;
}) {
  const timeRef = useRef<HTMLSpanElement>(null);

  useProgressFrames((seconds) => {
    writeText(timeRef.current, formatTimecode(Math.round(seconds * 1000)));
  });

  return (
    <StampRefresh
      onClick={onStampNow}
      title={
        pinned
          ? "Update timestamp to the current playhead"
          : "Pin this comment to the current playhead"
      }
    >
      <Repeat aria-hidden />
      <span>
        Stamp{" "}
        <span ref={timeRef} className="tabular-nums">
          0:00
        </span>
      </span>
    </StampRefresh>
  );
}

export default function CommentCompose({
  entityType,
  entityId,
  positionMs,
  onTogglePinned,
  onComposeStart,
  onStampNow,
  onPosted,
  inputRef,
}: {
  entityType: CommentEntityType;
  entityId: number;
  positionMs?: number | null;
  onTogglePinned?: () => void;
  onComposeStart?: () => void;
  onStampNow?: () => void;
  onPosted?: () => void;
  /** The composer's textarea, for a caller that moves focus into it. */
  inputRef?: Ref<HTMLTextAreaElement>;
}) {
  const backend = useCommentBackend();
  const apple = useIsApplePlatform();

  const [content, setContent] = useState("");
  const [saving, setSaving] = useState(false);
  const submittingRef = useRef(false);
  const localInputRef = useRef<HTMLTextAreaElement>(null);

  useImperativeHandle(
    inputRef,
    () => localInputRef.current as HTMLTextAreaElement,
    []
  );

  const handleSubmit = async () => {
    if (content.trim() === "" || submittingRef.current) return;
    submittingRef.current = true;
    setSaving(true);
    try {
      const result = await backend.create({
        targetType: entityType,
        targetId: entityId,
        content: content.trim(),
        positionMs: positionMs ?? null,
      });

      if (isActionError(result)) {
        toast.error(result.error || "Failed to post comment");
        return;
      }

      setContent("");

      onPosted?.();
    } finally {
      submittingRef.current = false;
      setSaving(false);
    }
  };

  const composeKey = useComposeKey(handleSubmit);

  const pinned = positionMs !== null && positionMs !== undefined;

  const handleStampNow = () => {
    onStampNow?.();
    localInputRef.current?.focus();
  };

  return (
    <Compose {...composeKey.focusProps}>
      <ComposeField>
        <ComposeInput
          ref={localInputRef}
          aria-label="Write a comment"
          onKeyDown={composeKey.onKeyDown}
          value={content}
          onChange={(e) => {
            const next = e.target.value;
            if (content === "" && next !== "") onComposeStart?.();
            setContent(next);
          }}
          onFocus={() => {
            if (content === "") onComposeStart?.();
          }}
          placeholder="Write a comment…"
          rows={2}
        />
        <ComposeFoot>
          {onTogglePinned || onStampNow ? (
            <div className="flex flex-wrap items-center gap-2">
              {onTogglePinned && (
                <Stamp
                  onClick={onTogglePinned}
                  aria-pressed={pinned}
                  title={
                    pinned
                      ? "Switch to a general comment"
                      : "Pin this comment to the playhead"
                  }
                >
                  <Clock aria-hidden="true" />
                  {pinned
                    ? `At ${formatTimecode(positionMs)}`
                    : "General comment"}
                </Stamp>
              )}
              {onStampNow && (
                <StampNowButton pinned={pinned} onStampNow={handleStampNow} />
              )}
            </div>
          ) : (
            <ComposeHint className="coarse:hidden">
              {apple ? "⌘+Enter to post" : "Ctrl+Enter to post"}
            </ComposeHint>
          )}
          <button
            type="button"
            className="flex items-center text-small coarse:min-h-11"
            onClick={handleSubmit}
            disabled={saving || content.trim() === ""}
          >
            {saving ? "Posting…" : "Comment"}
          </button>
        </ComposeFoot>
      </ComposeField>
    </Compose>
  );
}
