import { AppLink } from "@/components/navigation/AppLink";
import { authorName } from "@/components/comments/CommentAuthor";
import { commentHref } from "@/lib/comment-href";
import type { ProjectToday } from "@workspace/api/api";
import { pluralizeCount } from "@workspace/session-diff/format";
import {
  Row,
  RowMain,
  RowMeta,
  Rows,
  RowTitle,
} from "@workspace/ui/components/layout/rows";
import { formatTimecode } from "@workspace/ui/lib/format";
import type { Formatters } from "@workspace/ui/lib/formatters";
import { LABEL } from "@workspace/ui/lib/shell";
import { cn } from "@workspace/ui/lib/utils";

/**
 * What other people said since, each opening on the moment it was said about.
 */
export function NewComments({
  comments,
  total,
  projectId,
  format,
}: {
  comments: ProjectToday["comments"];
  total: number;
  projectId: number;
  format: Pick<Formatters, "relative">;
}) {
  const more = total - comments.length;
  return (
    <div className="mt-4">
      <h3 className={cn(LABEL, "pb-2 text-ink-soft")}>New comments</h3>
      <Rows>
        {comments.map((comment) => (
          <Row
            key={comment.id}
            as={AppLink}
            href={commentHref(
              projectId,
              {
                type: comment.entityType,
                id: comment.entityId,
                version: comment.version,
                positionMs: comment.positionMs,
              },
              comment.id
            )}
          >
            <RowMain>
              <RowTitle>{comment.excerpt}</RowTitle>
              <RowMeta>
                {authorName(comment)} on {comment.entityName}
                {comment.version !== null && ` v${comment.version}`}
                {comment.positionMs !== null &&
                  ` at ${formatTimecode(comment.positionMs)}`}
                {" · "}
                {format.relative(comment.createdAt)}
              </RowMeta>
            </RowMain>
          </Row>
        ))}
      </Rows>
      {more > 0 && (
        <p className="px-2 py-1.5 text-micro text-ink-soft">
          and {pluralizeCount(more, "more comment")}
        </p>
      )}
    </div>
  );
}
