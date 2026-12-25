import type { CommentWithUser } from "@workspace/api/api";
import { StatusChip } from "@workspace/ui/components/status-chip";
import { cn } from "@workspace/ui/lib/utils";

type Authored = Pick<CommentWithUser, "fromGuest"> & {
  user: { name: string } | null;
  via?: string | null;
};

/** An author's name in running text, where there is no room for a tag. */
export function authorName({ user, fromGuest }: Authored): string {
  const name = user?.name || "Unknown";
  return fromGuest ? `Guest ${name}` : name;
}

/**
 * Who wrote a comment. A guest picked their own name, which can be anyone's,
 * so the tag that marks them stands outside the name: it is never cut off with
 * it, and nothing in the name can move it.
 */
export function CommentAuthor({
  comment,
  className,
}: {
  comment: Authored;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex max-w-full min-w-0 items-baseline gap-1.5",
        className
      )}
    >
      {comment.fromGuest && (
        <StatusChip
          flag
          colour="var(--ink-soft)"
          className="flex-none self-center"
          title="Not a member: this came through a share link, under a name they chose"
        >
          Guest
        </StatusChip>
      )}
      <bdi className="min-w-0 truncate">{comment.user?.name || "Unknown"}</bdi>
      {comment.fromGuest && comment.via && (
        <span
          className="min-w-0 truncate text-micro text-ink-soft"
          title={`Came through the share link “${comment.via}”`}
        >
          via “<bdi>{comment.via}</bdi>”
        </span>
      )}
    </span>
  );
}
