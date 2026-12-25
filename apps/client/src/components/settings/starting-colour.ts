/** Mid-tone hues that read as a chip, a pie and a row fill on both themes. */
const STARTING_COLOURS = [
  /* eslint-disable no-restricted-syntax -- colours offered as data for a status or label, not styling */
  "#4A7FD4",
  "#D9903D",
  "#4CAF7A",
  "#D4577A",
  "#9A7FD1",
  "#3FA7A3",
  "#C7A93B",
  "#8A8A8A",
  /* eslint-enable no-restricted-syntax */
] as const;

/**
 * The colour a new status or label starts from: the first one the list does
 * not use yet, so a run of quick adds does not come out all one colour.
 */
export function startingColour(used: readonly string[]): string {
  const taken = new Set(used.map((colour) => colour.toLowerCase()));
  return (
    STARTING_COLOURS.find((colour) => !taken.has(colour.toLowerCase())) ??
    STARTING_COLOURS[used.length % STARTING_COLOURS.length] ??
    STARTING_COLOURS[0]
  );
}
