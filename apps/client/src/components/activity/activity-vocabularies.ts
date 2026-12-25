import type { ActivityVocabularies } from "@/components/activity/wording";
import {
  cachedCustomFields,
  cachedPriorityLevels,
  cachedStatuses,
} from "@/lib/server-data";
import { isActionError } from "@workspace/api/lib/action-result";

/**
 * The project's statuses and priority levels, which name the ids a status or
 * priority change records, and its custom fields of every kind, which name a
 * custom value's change and type its values. A vocabulary that fails to load
 * is left out, and the feed says only that the status or priority changed.
 */
export async function loadActivityVocabularies(
  projectId: number
): Promise<ActivityVocabularies> {
  const [statuses, priorityLevels, customFields] = await Promise.all([
    cachedStatuses(projectId),
    cachedPriorityLevels(projectId),
    cachedCustomFields(projectId),
  ]);
  return {
    statuses: isActionError(statuses) ? undefined : statuses,
    priorityLevels: isActionError(priorityLevels) ? undefined : priorityLevels,
    customFields,
  };
}
