"use client";

import { useFeedback } from "@/components/feedback/FeedbackProvider";
import { useProjectJobs } from "@/components/jobs/JobsProvider";
import {
  type InitialHeatmap,
  WeekStrip,
} from "@/components/project-home/WeekStrip";
import { AppLink } from "@/components/navigation/AppLink";
import { hrefFromParsedRoute } from "@/lib/utils";
import { useSetting } from "@/lib/settings/provider";
import { pluralizeCount } from "@workspace/session-diff/format";
import type { ProjectToday } from "@workspace/api/api";
import {
  type ActionError,
  isActionError,
} from "@workspace/api/lib/action-result";
import { cn } from "@workspace/ui/lib/utils";
import { Suspense, use } from "react";
import { todaySentence, unreadClause } from "./today-copy";

/**
 * The project masthead's readout: the week strip, then one sentence on what
 * landed in the project's new window, what is running and what has gone quiet.
 * Viewers see only the rendered music clauses; editors also see a jump link
 * when unassigned DAW sets are waiting in the inbox.
 */
export function TodayReadout({
  projectId,
  today,
  initialHeatmap,
  canEdit = true,
  empty = false,
}: {
  projectId: number;
  today: Promise<ProjectToday | ActionError>;
  initialHeatmap?: InitialHeatmap;
  canEdit?: boolean;
  empty?: boolean;
}) {
  if (empty) {
    return (
      <p className="text-body text-ink-soft">
        Ready for your first session or audio version
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <WeekStrip projectId={projectId} initialHeatmap={initialHeatmap} />
      <Suspense fallback={<TodaySentenceFallback />}>
        <TodaySentence projectId={projectId} today={today} canEdit={canEdit} />
      </Suspense>
    </div>
  );
}

function TodaySentenceFallback() {
  return (
    <p data-slot="today-sentence-fallback" aria-hidden className="text-body">
      <span className="inline-block h-[0.85em] w-72 max-w-full rounded-sm border border-rule/70 bg-paper-sunk align-middle" />
    </p>
  );
}

const CLAUSE_LINK =
  "text-ink-soft underline-offset-4 motion-ink hover:text-ink hover:underline";

function TodaySentence({
  projectId,
  today,
  canEdit,
}: {
  projectId: number;
  today: Promise<ProjectToday | ActionError>;
  canEdit: boolean;
}) {
  const result = use(today);
  const newHours = useSetting("project-conventions.todayNewHours");
  const running = useProjectJobs().filter(
    (job) => job.status === "running"
  ).length;
  const { summary } = useFeedback();
  const unassignedTotal =
    canEdit && !isActionError(result) ? result.unassignedSets.total : 0;

  return (
    <p className="text-body text-ink">
      {todaySentence({
        renders: isActionError(result) ? 0 : result.counts.renders,
        saves: canEdit && !isActionError(result) ? result.counts.saves : 0,
        running,
        quiet: isActionError(result) ? 0 : result.quiet.total,
        newHours,
      })}
      {summary !== null && summary.unread > 0 && (
        <>
          {" · "}
          <AppLink
            href={`${hrefFromParsedRoute({ kind: "feedback" }, projectId)}?show=unread`}
            className={cn(CLAUSE_LINK, "text-ink")}
          >
            {unreadClause(summary.unread, summary.mentions)}
          </AppLink>
        </>
      )}
      {unassignedTotal > 0 && (
        <>
          {" · "}
          <a href="#unassigned-sets" className={CLAUSE_LINK}>
            {pluralizeCount(unassignedTotal, "unassigned DAW set")}
          </a>
        </>
      )}
    </p>
  );
}
