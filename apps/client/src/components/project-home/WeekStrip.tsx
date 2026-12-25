"use client";

import { AppLink } from "@/components/navigation/AppLink";
import { useHeatmapWindow } from "@/hooks/use-heatmap-window";
import { clientGetProjectHeatmap } from "@/lib/client-api";
import { YEAR_WEEKS } from "@/lib/heatmap-range";
import { hrefFromParsedRoute } from "@/lib/utils";
import type { HeatmapDay, ProjectToday } from "@workspace/api/api";
import {
  type ActionError,
  isActionError,
} from "@workspace/api/lib/action-result";
import {
  Collapsible,
  CollapsibleChevron,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@workspace/ui/components/collapsible";
import { useFormat } from "@workspace/ui/components/format-provider";
import { Heatmap } from "@workspace/ui/components/heatmap";
import { useArrivalKind } from "@workspace/ui/components/motion/arrival";
import { Suspense, use, useEffect, useState } from "react";

export type InitialHeatmap = Promise<{
  days: HeatmapDay[];
  query: { from: number; to: number; tz: string };
} | null>;

type Today = Promise<ProjectToday | ActionError>;

const WEEK_DAYS = 7;
const WEEK_MS = WEEK_DAYS * 24 * 60 * 60 * 1000;

/** The tail of the strip's caption: how long ago the project was last saved,
 *  opening the set that was. */
function LastSave({ projectId, today }: { projectId: number; today: Today }) {
  const format = useFormat();
  const result = use(today);
  if (isActionError(result) || result.lastSave === null) return null;
  const { sessionId, sessionName, savedAt } = result.lastSave;
  return (
    <>
      {" · "}
      <AppLink
        href={hrefFromParsedRoute({ kind: "session", sessionId }, projectId)}
        title={`Open the set ${sessionName}`}
        className="underline decoration-rule-strong underline-offset-4 motion-ink hover:text-ink hover:decoration-ink"
      >
        last save {format.relative(savedAt)}
      </AppLink>
    </>
  );
}

/**
 * The trailing seven days of saves as one row of cells, with a caption, for
 * the project masthead, and the year behind them on request. The strip is
 * always drawn: before the fetch settles, or if it fails, every cell sits at
 * level 0 so the masthead never reflows or errors.
 */
export function WeekStrip({
  projectId,
  today,
  initialHeatmap,
}: {
  projectId: number;
  today: Today;
  /** The year the server already fetched for the page, used as it is when it
   *  was cut in the viewer's zone. */
  initialHeatmap?: InitialHeatmap;
}) {
  const { from, to, query, weekStart } = useHeatmapWindow(YEAR_WEEKS);
  const sweep = useArrivalKind() === "load";

  const [days, setDays] = useState<HeatmapDay[]>([]);

  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      const initial = await initialHeatmap?.catch(() => null);
      if (cancelled) return;
      if (
        initial &&
        initial.query.tz === query.tz &&
        initial.query.to >= query.to
      ) {
        setDays(initial.days);
        return;
      }
      const result = await clientGetProjectHeatmap(projectId, query);
      if (cancelled) return;
      setDays(isActionError(result) ? [] : result);
    };

    void load();

    return () => {
      cancelled = true;
    };
  }, [projectId, query, initialHeatmap]);

  const weekFrom = new Date(to.getTime() - WEEK_MS);
  const firstDay = weekFrom.toISOString().slice(0, 10);
  const week = days.filter(({ day }) => day >= firstDay);
  const active = week.filter(({ saves }) => saves > 0).length;

  return (
    <Collapsible defaultOpen={false} className="flex flex-col gap-2">
      <Heatmap
        days={week}
        from={weekFrom}
        to={to}
        layout="strip"
        sweep={sweep}
      />
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-micro text-ink-soft">
        <p>
          {active === 0
            ? `no saves in the last ${WEEK_DAYS} days`
            : `saved ${active} of the last ${WEEK_DAYS} days`}
          <Suspense fallback={null}>
            <LastSave projectId={projectId} today={today} />
          </Suspense>
        </p>
        <CollapsibleTrigger className="inline-flex items-center gap-1 motion-ink hover:text-ink coarse:min-h-11">
          <CollapsibleChevron />
          Past year
        </CollapsibleTrigger>
      </div>
      <CollapsibleContent>
        <Heatmap
          days={days}
          from={from}
          to={to}
          weekStart={weekStart}
          showLegend
        />
      </CollapsibleContent>
    </Collapsible>
  );
}
