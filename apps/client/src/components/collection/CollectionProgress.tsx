import { RailLabel } from "@workspace/ui/components/layout/rail";
import { pluralizeCount } from "@workspace/session-diff/format";
import { Meter } from "@workspace/ui/components/table";

/**
 * How far the collection has got: the average completion across every track,
 * as a figure and a meter, over how many tracks have reached the end of the
 * status pipeline.
 */
export function CollectionProgress({
  value,
  trackCount,
  completeCount,
}: {
  value: number;
  trackCount?: number;
  completeCount?: number;
}) {
  const percent = Math.round(value);

  return (
    <div>
      <RailLabel action={<span>{percent}%</span>}>OVERALL PROGRESS</RailLabel>
      <Meter
        value={percent}
        className={"mt-2"}
        barClassName={"motion-settle"}
        title={
          trackCount === undefined
            ? undefined
            : `Average completion across ${pluralizeCount(trackCount, "track")}`
        }
      />
      {completeCount !== undefined && trackCount !== undefined && (
        <p className="mt-2 font-mono text-micro text-ink-soft tabular-nums">
          {completeCount} of {pluralizeCount(trackCount, "track")} finished
        </p>
      )}
    </div>
  );
}
