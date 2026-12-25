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
import { newSinceLabel, todaySentence, unreadClause } from "./today-copy";

/**
 * The project masthead's readout: the week strip, once dit has recorded a save
 * for it to count, then one sentence on what landed since the viewer was last
 * here, what is running and what has gone quiet. Viewers see everything but
 * the saves; editors also see a jump link
 * when unassigned DAW sets are waiting in the inbox.
 */
export function TodayReadout({
  projectId,
  today,
  initialHeatmap,
  canEdit = true,
  empty = false,
  hasSaves = true,
}: {
  projectId: number;
  today: Promise<ProjectToday | ActionError>;
  initialHeatmap?: InitialHeatmap;
  canEdit?: boolean;
  empty?: boolean;
  /** Whether the project has ever had a save. */
  hasSaves?: boolean;
}) {
  if (empty) {
    return (
      <p className="pt-4 text-body text-ink-soft">
        Ready for your first session or audio version
      </p>
    );
  }

  return (
    <div className={cn("flex flex-col gap-3", !hasSaves && "pt-4")}>
      {hasSaves && (
        <WeekStrip
          projectId={projectId}
          today={today}
          initialHeatmap={initialHeatmap}
        />
      )}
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
  const firstVisitHours = useSetting("project-conventions.todayNewHours");
  const running = useProjectJobs().filter(
    (job) => job.status === "running"
  ).length;
  const { summary } = useFeedback();
  const unread = summary?.unread ?? 0;
  const read = isActionError(result) ? null : result;
  const unassignedTotal = canEdit ? (read?.unassignedSets.total ?? 0) : 0;

  return (
    <p className="text-body text-ink">
      {todaySentence({
        versions: read?.counts.renders ?? 0,
        // The unread count beside it covers them, with a way to read them.
        comments: unread > 0 ? 0 : (read?.counts.comments ?? 0),
        saves: canEdit ? (read?.counts.saves ?? 0) : 0,
        running,
        quiet: read?.quiet.total ?? 0,
        since: newSinceLabel(read, firstVisitHours),
      })}
      {summary !== null && unread > 0 && (
        <>
          {" · "}
          <AppLink
            href={`${hrefFromParsedRoute({ kind: "feedback" }, projectId)}?show=unread`}
            className={cn(CLAUSE_LINK, "text-ink")}
          >
            {unreadClause(unread, summary.mentions)}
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
