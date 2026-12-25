import type { Status } from "@workspace/api/api";

type Placed = Pick<Status, "percentage"> & { rank?: number };

/** Statuses in the order the project lists them; a tie falls to the percentage. */
export const inStatusOrder = <T extends Placed>(statuses: readonly T[]): T[] =>
  statuses.toSorted(
    (a, b) => (a.rank ?? 0) - (b.rank ?? 0) || a.percentage - b.percentage
  );
