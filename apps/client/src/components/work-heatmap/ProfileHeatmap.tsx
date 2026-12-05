"use client";

import { clientGetMyHeatmap } from "@/lib/client-api";
import { useHeatmapWindow } from "@/hooks/use-heatmap-window";
import { YEAR_WEEKS } from "@/lib/heatmap-range";
import { pluralizeCount } from "@workspace/session-diff/format";
import type { UserHeatmapDay } from "@workspace/api/api";
import { isActionError } from "@workspace/api/lib/action-result";
import { Heatmap } from "@workspace/ui/components/heatmap";
import { streaks } from "@workspace/ui/lib/heatmap";
import { useEffect, useState } from "react";

/**
 * The cross-project save-activity grid on the profile page. Unfiltered — the
 * `/me/heatmap` route takes no filters — and `/me/heatmap` carries per-day
 * project counts only, so the caption reports the peak projects touched in a
 * single day rather than claiming a cross-window distinct total.
 */
export function ProfileHeatmap() {
  const { from, to, today, query, weekStart } = useHeatmapWindow(YEAR_WEEKS);

  const [days, setDays] = useState<UserHeatmapDay[]>([]);

  useEffect(() => {
    let cancelled = false;

    void clientGetMyHeatmap(query).then((result) => {
      if (cancelled) return;
      setDays(isActionError(result) ? [] : result);
    });

    return () => {
      cancelled = true;
    };
  }, [query]);

  const totalSaves = days.reduce((sum, d) => sum + d.saves, 0);
  const peakDailyProjects = days.reduce(
    (max, d) => Math.max(max, d.projects),
    0
  );
  const { longest, since } = streaks(days, today);

  const lede = [
    `${pluralizeCount(totalSaves, "save")} on ${pluralizeCount(days.length, "day")}`,
    peakDailyProjects > 0
      ? `up to ${pluralizeCount(peakDailyProjects, "project")} in a day`
      : null,
    `longest streak ${pluralizeCount(longest, "day")}`,
    since == null
      ? null
      : since === 0
        ? "last save today"
        : `last save ${pluralizeCount(since, "day")} ago`,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className="flex flex-col gap-3">
      <Heatmap days={days} from={from} to={to} weekStart={weekStart} />
      <p className="text-micro text-ink-soft">{lede}</p>
    </div>
  );
}
