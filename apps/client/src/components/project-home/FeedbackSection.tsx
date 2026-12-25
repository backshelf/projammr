import { getFeedback } from "@/actions/feedback";
import { FeedbackThreads } from "@/components/feedback/FeedbackThreads";
import { AppLink } from "@/components/navigation/AppLink";
import { hrefFromParsedRoute } from "@/lib/utils";
import { isActionError } from "@workspace/api/lib/action-result";
import { Arrive } from "@workspace/ui/components/layout/arrive";
import { SectionHead } from "@workspace/ui/components/layout/section-head";

/** As many as a home page can hold and still be a home page. */
const SHOWN = 5;

/**
 * The comments last talked about that nobody has resolved, and the way to the
 * rest. Renders nothing when there are none or the read failed.
 */
export async function FeedbackSection({
  projectId,
  canEdit,
}: {
  projectId: number;
  canEdit: boolean;
}) {
  const feedback = await getFeedback(projectId, { show: "open", limit: SHOWN });
  if (isActionError(feedback) || feedback.threads.length === 0) return null;

  return (
    <Arrive>
      <section>
        <SectionHead count={feedback.total}>OPEN FEEDBACK</SectionHead>
        <FeedbackThreads
          projectId={projectId}
          threads={feedback.threads}
          canResolve={canEdit}
        />
        {feedback.total > feedback.threads.length && (
          <AppLink
            href={hrefFromParsedRoute({ kind: "feedback" }, projectId)}
            className="mt-3 inline-flex items-center text-small text-ink-soft motion-ink hover:text-ink focus-visible:focus-ring coarse:min-h-11"
          >
            All {feedback.total} open comments
          </AppLink>
        )}
      </section>
    </Arrive>
  );
}
