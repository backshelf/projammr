import { listSharelinks } from "@/actions/sharelinks";
import { ReadErrorState } from "@/components/feedback/ReadErrorState";
import { ShareLinkRows } from "@/components/sharing/ShareLinkRows";
import { redirectIfUnauthorized } from "@/lib/loaded";
import type { NewShareRequest } from "@workspace/api/api";
import { isActionError } from "@workspace/api/lib/action-result";
import { Arrive } from "@workspace/ui/components/layout/arrive";
import { RailLabel } from "@workspace/ui/components/layout/rail";

/**
 * The contents of the rail's sharing block, on the track and collection pages
 * alike. The block itself is the page's, so its hairline seam is drawn
 * whether or not the links have arrived yet.
 */
export async function SharingRail({
  entityType,
  entityId,
  projectId,
}: {
  entityType: NewShareRequest["entityType"];
  entityId: number;
  projectId: number;
}) {
  const result = await listSharelinks(entityType, entityId);
  if (isActionError(result)) {
    redirectIfUnauthorized(result);
    return (
      <Arrive>
        <RailLabel>SHARING</RailLabel>
        <ReadErrorState variant="compact" title="Couldn't load share links." />
      </Arrive>
    );
  }

  return (
    <Arrive>
      <ShareLinkRows
        entityType={entityType}
        entityId={entityId}
        projectId={projectId}
        links={result}
      />
    </Arrive>
  );
}
