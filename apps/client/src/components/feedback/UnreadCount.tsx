"use client";

import { useFeedback } from "@/components/feedback/FeedbackProvider";
import type { EntityKind } from "@workspace/api/lib/enums";
import { pluralizeCount } from "@workspace/session-diff/format";
import { cn } from "@workspace/ui/lib/utils";

/** A count of unread comments, in the artwork's colour; nothing at zero. */
export function UnreadCount({
  count,
  className,
}: {
  count: number;
  className?: string;
}) {
  if (count === 0) return null;
  const label = pluralizeCount(count, "unread comment");
  return (
    <span
      title={label}
      className={cn(
        "inline-flex h-4 min-w-4 flex-none items-center justify-center rounded-full bg-art px-1 text-micro/none text-paper tabular-nums",
        className
      )}
    >
      <span aria-hidden>{count > 99 ? "99+" : count}</span>
      <span className="sr-only">{label}</span>
    </span>
  );
}

/** The unread comments on one track, collection or set, beside its name. */
export function UnreadMark({ kind, id }: { kind: EntityKind; id: number }) {
  return <UnreadCount count={useFeedback().unreadOn(kind, id)} />;
}
