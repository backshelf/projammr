/** The rows of a list that are not archived, in their order. */
export function withoutArchived<Row extends { archivedAt: string | null }>(
  rows: readonly Row[]
): Row[] {
  return rows.filter((row) => !row.archivedAt);
}

/** A list with its archived rows named as such, for a picker that lists both. */
export function namingArchived<
  Row extends { title: string; archivedAt: string | null },
>(rows: readonly Row[]): Row[] {
  return rows.map((row) =>
    row.archivedAt ? { ...row, title: `${row.title} (archived)` } : row
  );
}
