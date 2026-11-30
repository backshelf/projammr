"use client";

import { weekStripCaption } from "@/components/project-home/week-strip";
import { useHeatmapWindow } from "@/hooks/use-heatmap-window";
import { clientGetProjectHeatmap } from "@/lib/client-api";
import type { HeatmapDay } from "@workspace/api/api";
import { isActionError } from "@workspace/api/lib/action-result";
import { Heatmap } from "@workspace/ui/components/heatmap";
import { useArrivalKind } from "@workspace/ui/components/motion/arrival";
import { useEffect, useState } from "react";

export type InitialHeatmap = Promise<{
  days: HeatmapDay[];
  query: { from: number; to: number; tz: string };
} | null>;

/**
 * The trailing seven days of saves as one row of cells, with a caption, for
 * the project masthead. Always drawn: before the fetch settles, or if it
 * fails, every cell sits at level 0 so the masthead never reflows or errors.
 */
export function WeekStrip({
  projectId,
  initialHeatmap,
}: {
  projectId: number;
  /** Year-window heatmap already fetched by the server for the project page;
   *  when its window covers this strip in the same timezone, the trailing
   *  seven days are sliced locally without an extra API round trip. */
  initialHeatmap?: InitialHeatmap;
}) {
  const { from, to, today, query } = useHeatmapWindow(1);
  const sweep = useArrivalKind() === "load";

  const [days, setDays] = useState<HeatmapDay[]>([]);

  useEffect(() => {
    let cancelled = false;

    const fromDay = from.toISOString().slice(0, 10);
    const toDay = to.toISOString().slice(0, 10);

    const load = async () => {
      if (initialHeatmap) {
        const initial = await initialHeatmap.catch(() => null);
        if (cancelled) return;
        if (
          initial &&
          initial.query.tz === query.tz &&
          initial.query.from <= query.from &&
          initial.query.to >= query.to
        ) {
          setDays(
            initial.days.filter((d) => d.day >= fromDay && d.day < toDay)
          );
          return;
        }
      }
      const result = await clientGetProjectHeatmap(projectId, query);
      if (cancelled) return;
      setDays(isActionError(result) ? [] : result);
    };

    void load();

    return () => {
      cancelled = true;
    };
  }, [projectId, query, from, to, initialHeatmap]);

  return (
    <div className="flex flex-col gap-2">
      <Heatmap days={days} from={from} to={to} layout="strip" sweep={sweep} />
      <p className="text-micro text-ink-soft">
        {weekStripCaption(days, today)}
      </p>
    </div>
  );
}
