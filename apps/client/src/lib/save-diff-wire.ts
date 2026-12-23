import type { SessionSaveDiff } from "@workspace/api/api";
import type { DiffChip, SaveDiff } from "@workspace/session-diff";
import type { Formatters } from "@workspace/ui/lib/formatters";

/**
 * Rehydrates a server-computed `GET /api/sessions/:id/diff` response into the
 * client `SaveDiff` model, attaching viewer formatting callbacks to any ruler
 * readouts.
 */
export function hydrateSaveDiff(
  wire: SessionSaveDiff,
  format: Formatters
): SaveDiff {
  return {
    first: wire.first,
    changed: wire.changed,
    chips: wire.chips as DiffChip[],
    readouts: wire.readouts.map((readout) => {
      if (readout.gauge !== "ruler") return readout;
      const { min, max, stops, unit, ...rest } = readout;
      return {
        ...rest,
        ruler: {
          min,
          max,
          stops,
          unit,
          format: (value) => format.number(Math.round(value)),
          formatMark:
            unit === "BPM"
              ? (value) => format.tempo(value, { unit: false, whole: true })
              : (value) => format.number(Math.round(value)),
        },
      };
    }),
    structure: wire.structure,
    samples: wire.samples,
    colors: wire.colors,
  };
}
