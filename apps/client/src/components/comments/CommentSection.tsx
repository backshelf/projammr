import { getCommentsForTarget, getCommentsForTrack } from "@/actions/comments";
import { isActionError } from "@workspace/api/lib/action-result";
import { EmptySection } from "@workspace/ui/components/layout/empty-section";
import {
  SectionHead,
  type SectionProminence,
} from "@workspace/ui/components/layout/section-head";
import type { EntityKind } from "@workspace/api/lib/enums";
import CommentCompose from "./CommentCompose";
import { TargetCommentList } from "./TargetCommentList";
import { TrackCommentsSection } from "./TrackCommentsSection";
import { Arrive } from "@workspace/ui/components/layout/arrive";

export default async function CommentSection({
  entityType,
  entityId,
  prominence,
  hint,
}: {
  entityType: EntityKind;
  entityId: number;
  prominence?: SectionProminence;
  /** One line under the head saying what these comments are about, where the
   *  page carries another kind of comment beside them. */
  hint?: string;
}) {
  const comments = await getCommentsForTarget(entityType, entityId);
  const roots = isActionError(comments)
    ? comments
    : comments.filter((c) => c.parentId === null);

  return (
    <EmptySection
      label={"COMMENTS"}
      empty={!isActionError(roots) && roots.length === 0}
      add={"Comment"}
    >
      <section>
        <SectionHead
          count={isActionError(roots) ? undefined : roots.length}
          prominence={prominence}
        >
          COMMENTS
        </SectionHead>
        {hint && <p className={"mb-3.5 text-small text-ink-soft"}>{hint}</p>}
        <Arrive>
          <TargetCommentList
            kind={entityType}
            entityId={entityId}
            comments={roots}
          />
        </Arrive>
        <CommentCompose entityType={entityType} entityId={entityId} />
      </section>
    </EmptySection>
  );
}

/** Server wrapper that fetches the comments on the track and on every version of
 *  it, and hands them to the client `TrackCommentsSection` inside
 *  `TrackAudioProvider`. */
export async function TrackCommentSection({
  trackId,
  trackTitle,
  artists,
}: {
  trackId: number;
  trackTitle: string;
  artists: string[];
}) {
  const comments = await getCommentsForTrack(trackId);

  return (
    <TrackCommentsSection
      trackId={trackId}
      trackTitle={trackTitle}
      artists={artists}
      trackComments={comments}
    />
  );
}
