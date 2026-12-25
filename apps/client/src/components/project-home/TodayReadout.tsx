"use client";

import { useProjectJobs } from "@/components/jobs/JobsProvider";
import {
  type InitialHeatmap,
  WeekStrip,
} from "@/components/project-home/WeekStrip";
import { useSetting } from "@/lib/settings/provider";
import { pluralizeCount } from "@workspace/session-diff/format";
import type { ProjectToday } from "@workspace/api/api";
import {
  type ActionError,
  isActionError,
} from "@workspace/api/lib/action-result";
import { Suspense, use } from "react";
import { newSinceLabel, todaySentence } from "./today-copy";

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
      <p className="text-body text-ink-soft">
        Ready for your first session or audio version
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {hasSaves && (
        <WeekStrip
          projectId={projectId}
          today={today}
          initialHeatmap={initialHeatmap}
        />
      )}
      <Suspense fallback={<TodaySentenceFallback />}>
        <TodaySentence today={today} canEdit={canEdit} />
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

function TodaySentence({
  today,
  canEdit,
}: {
  today: Promise<ProjectToday | ActionError>;
  canEdit: boolean;
}) {
  const result = use(today);
  const firstVisitHours = useSetting("project-conventions.todayNewHours");
  const running = useProjectJobs().filter(
    (job) => job.status === "running"
  ).length;
  const read = isActionError(result) ? null : result;
  const unassignedTotal = canEdit ? (read?.unassignedSets.total ?? 0) : 0;

  return (
    <p className="text-body text-ink">
      {todaySentence({
        versions: read?.counts.renders ?? 0,
        comments: read?.counts.comments ?? 0,
        saves: canEdit ? (read?.counts.saves ?? 0) : 0,
        running,
        quiet: read?.quiet.total ?? 0,
        since: newSinceLabel(read, firstVisitHours),
      })}
      {unassignedTotal > 0 && (
        <>
          {" · "}
          <a
            href="#unassigned-sets"
            className="text-ink-soft underline-offset-4 motion-ink hover:text-ink hover:underline"
          >
            {pluralizeCount(unassignedTotal, "unassigned DAW set")}
          </a>
        </>
      )}
    </p>
  );
}
