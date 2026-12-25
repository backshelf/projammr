import { getProjectFeed } from "@/actions/activity";
import { loadActivityVocabularies } from "@/components/activity/activity-vocabularies";
import { cachedFormatters } from "@/lib/formatters";
import { CollapsibleSection } from "@workspace/ui/components/layout/collapsible-section";
import type { EntityKind } from "@workspace/api/api";
import { isActionError } from "@workspace/api/lib/action-result";
import { Arrive } from "@workspace/ui/components/layout/arrive";
import { ActivityList } from "./ActivityList";

/**
 * What happened lately, newest first. Scoped to one entity when `entityType`
 * and `entityId` are given, otherwise the whole project. Folded unless
 * `defaultOpen`: on a track's or a collection's page it is the page's history,
 * not its content. Renders nothing when nothing has happened yet.
 */
export async function ActivityFeed({
  projectId,
  entityType,
  entityId,
  limit = 15,
  defaultOpen = false,
}: {
  projectId: number;
  entityType?: EntityKind;
  entityId?: number;
  /** How many entries it opens on; the reader asks for the older ones. */
  limit?: number;
  defaultOpen?: boolean;
}) {
  const { timeZone } = await cachedFormatters(projectId);
  const feed = await getProjectFeed(projectId, {
    entityType,
    entityId,
    limit,
    tz: timeZone,
  });
  if (isActionError(feed) || feed.entries.length === 0) return null;

  const vocabularies = await loadActivityVocabularies(projectId);

  return (
    <Arrive>
      <CollapsibleSection label={"ACTIVITY"} defaultOpen={defaultOpen}>
        <ActivityList
          feed={feed}
          projectId={projectId}
          entityType={entityType}
          entityId={entityId}
          vocabularies={vocabularies}
        />
      </CollapsibleSection>
    </Arrive>
  );
}
