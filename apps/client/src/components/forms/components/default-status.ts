import type { ActionError, Status } from "@workspace/api/api";
import { use } from "react";

import { useSetting } from "@/lib/settings/provider";

import { unwrapStatuses } from "./field-resolver";

/**
 * A default status id as a status field's raw draft: the id when the project
 * still has that status, else the first of its statuses, which is the one the
 * server gives a row that names none.
 */
export function defaultStatusRaw(
  statusId: number,
  statuses: readonly Pick<Status, "id">[]
): string {
  const status = statuses.find((s) => s.id === statusId) ?? statuses[0];
  return status ? String(status.id) : "";
}

/**
 * A new form's starting status: the project's default for `key`, filtered
 * against the statuses the form offers. Suspends until they load.
 */
export function useDefaultStatusRaw(
  key: "project-defaults.trackStatusId" | "project-defaults.collectionStatusId",
  statusesProm: Promise<Status[] | ActionError>
): string {
  const statusId = useSetting(key);
  return defaultStatusRaw(statusId, unwrapStatuses(use(statusesProm)));
}
