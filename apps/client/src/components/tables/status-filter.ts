import type { Status } from "@workspace/api/api";

import type { FilterColumnConfig, FilterOption } from "./generic-table-types";

/**
 * The status filter tracks and collections offer: any set of the project's
 * statuses, keyed by id as the server's `status` param and facet counts are.
 */
export function statusFilterColumn(
  statuses: readonly Pick<Status, "id" | "name">[]
): FilterColumnConfig {
  return {
    id: "status",
    label: "Status",
    param: "status",
    multiple: true,
    options: statuses.map((status) => ({
      value: String(status.id),
      label: status.name,
    })),
  };
}

/**
 * "Unfinished": ticks every status short of 100%, each then unticked like any
 * other. Not offered when the project has no such status.
 */
export function unfinishedShortcuts(
  statuses: readonly Pick<Status, "id" | "percentage">[]
): FilterOption[] {
  const ids = statuses
    .filter((status) => status.percentage < 100)
    .map((status) => status.id);
  return ids.length > 0 ? [{ value: ids.join(","), label: "Unfinished" }] : [];
}
