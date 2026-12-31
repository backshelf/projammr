"use client";

import { useCommentBackend } from "@/components/comments/comment-backend";
import { CommentAuthor } from "@/components/comments/CommentAuthor";
import {
  audioCommentStore,
  commentStoreKey,
} from "@/components/comments/comment-store";
import { STAMP_SHAPE } from "@/components/comments/compose-ui";
import { excerptOf } from "@/components/comments/excerpt";
import { UnreadCount } from "@/components/feedback/UnreadCount";
import { AppLink } from "@/components/navigation/AppLink";
import { VersionBadge } from "@workspace/ui/components/version-badge";
import { ENTITIES } from "@/entities";
import { commentHref } from "@/lib/comment-href";
import { hrefFromParsedRoute } from "@/lib/utils";
import { Clock } from "@backshelf/icons";
import type { FeedbackThread } from "@workspace/api/api";
import { isActionError } from "@workspace/api/lib/action-result";
import { Button } from "@workspace/ui/components/button";
import { useFormat } from "@workspace/ui/components/format-provider";
import { formatTimecode } from "@workspace/ui/lib/format";
import { cn } from "@workspace/ui/lib/utils";
import { useState } from "react";
import { toast } from "sonner";

/** Threads that follow one another about the same thing, under its name. */
function byAbout(threads: readonly FeedbackThread[]) {
  const groups: {
    about: FeedbackThread["about"];
    threads: FeedbackThread[];
  }[] = [];
  for (const thread of threads) {
    const last = groups.at(-1);
    if (
      last?.about.type === thread.about.type &&
      last.about.id === thread.about.id
    ) {
      last.threads.push(thread);
    } else {
      groups.push({ about: thread.about, threads: [thread] });
    }
  }
  return groups;
}

/**
 * Comment threads waiting on someone, grouped by what they are about. Each
 * leads to the comment itself, at its version and its moment: to the first one
 * unread where there is one.
 */
export function FeedbackThreads({
  projectId,
  threads,
  canResolve,
}: {
  projectId: number;
  threads: readonly FeedbackThread[];
  canResolve: boolean;
}) {
  return (
    <div className="flex flex-col gap-6">
      {byAbout(threads).map(({ about, threads: group }) => (
        <section
          key={`${about.type}:${about.id}:${group[0]!.id}`}
          aria-label={about.name}
        >
          <h3 className="mb-1.5 flex min-w-0 items-baseline gap-2 text-body font-normal">
            <AppLink
              href={hrefFromParsedRoute(
                ENTITIES[about.type].pageRoute(about.id, {}),
                projectId
              )}
              className="min-w-0 truncate text-ink underline-offset-4 hover:underline"
            >
              {about.name}
            </AppLink>
            <span className="shrink-0 text-micro text-ink-soft">
              {ABOUT_WORD[about.type]}
            </span>
          </h3>
          <ul className="m-0 list-none p-0">
            {group.map((thread) => (
              <ThreadRow
                key={thread.id}
                projectId={projectId}
                thread={thread}
                canResolve={canResolve}
              />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

const ABOUT_WORD: Record<FeedbackThread["about"]["type"], string> = {
  project: "Project",
  collection: "Collection",
  track: "Track",
  session: "Set",
};

function ThreadRow({
  projectId,
  thread,
  canResolve,
}: {
  projectId: number;
  thread: FeedbackThread;
  canResolve: boolean;
}) {
  const backend = useCommentBackend();
  const format = useFormat();
  const [resolving, setResolving] = useState(false);
  const { about, version, positionMs } = thread;

  const resolve = async () => {
    if (!backend.resolve) return;
    setResolving(true);
    // The action renders this list again, without the thread.
    const result = await backend
      .resolve(thread.id)
      .catch(() => ({ error: "Failed to resolve comment" }));
    setResolving(false);
    if (isActionError(result)) {
      toast.error(result.error);
      return;
    }
    if (thread.targetType === "track_audio") {
      audioCommentStore.expire(
        commentStoreKey(backend, thread.targetId),
        thread.targetId,
        backend
      );
    }
  };

  return (
    <li className="relative flex items-start gap-3 border-t border-rule py-3 motion-ink hover:bg-[color-mix(in_oklab,var(--ink)_4%,transparent)]">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-small text-ink">
          <UnreadCount count={thread.unreadCount} />
          {version != null && <VersionBadge version={version} />}
          {positionMs != null && (
            <span className={cn(STAMP_SHAPE, "art-chip")}>
              <Clock aria-hidden />
              {formatTimecode(positionMs)}
            </span>
          )}
          <CommentAuthor comment={thread} />
          <time
            dateTime={thread.lastCommentAt}
            title={format.dateTime(thread.lastCommentAt)}
            className="text-micro text-ink-soft tabular-nums"
          >
            {format.relative(thread.lastCommentAt)}
          </time>
          {thread.mentionsViewer && (
            <span className="text-micro text-art">Mentions you</span>
          )}
        </div>
        <p className="mt-1 text-small [overflow-wrap:anywhere] text-ink-soft">
          <AppLink
            href={commentHref(
              projectId,
              { type: about.type, id: about.id, version, positionMs },
              thread.firstUnreadId ?? thread.id
            )}
            // The whole row is the link; the button beside it stands above.
            className="after:absolute after:inset-0 after:content-[''] hover:text-ink focus-visible:focus-ring"
          >
            {excerptOf(thread.content)}
          </AppLink>
        </p>
        {(thread.replyCount > 0 || thread.resolvedAt != null) && (
          <p className="mt-1 text-micro text-ink-soft">
            {[
              thread.replyCount > 0 &&
                (thread.replyCount === 1
                  ? "1 reply"
                  : `${thread.replyCount} replies`),
              thread.resolvedAt != null && "Resolved",
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        )}
      </div>
      {canResolve && thread.resolvedAt == null && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="relative shrink-0"
          disabled={resolving}
          onClick={() => void resolve()}
        >
          Resolve
        </Button>
      )}
    </li>
  );
}
