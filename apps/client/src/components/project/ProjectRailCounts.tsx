import { AppLink } from "@/components/navigation/AppLink";
import { hrefFromParsedRoute } from "@/lib/utils";
import { MetadataItem } from "@workspace/ui/components/layout/metadata-item";
import {
  RailBlock,
  RailIdentity,
  RailLabel,
} from "@workspace/ui/components/layout/rail";
import { pluralizeCount } from "@workspace/session-diff/format";
import {
  ActionError,
  CollectionSummary,
  ProjectCounts,
} from "@workspace/api/api";
import { isActionError } from "@workspace/api/lib/action-result";
import type { ReactNode } from "react";

export async function ProjectRailCounts({
  projectId,
  name,
  cover,
  action,
  collectionsPromise,
  countsPromise,
}: {
  projectId?: number;
  name: string;
  cover?: ReactNode;
  action?: ReactNode;
  collectionsPromise: Promise<CollectionSummary[] | ActionError>;
  countsPromise: Promise<ProjectCounts | ActionError>;
}) {
  const [collections, counts] = await Promise.all([
    collectionsPromise,
    countsPromise,
  ]);

  if (isActionError(collections) && isActionError(counts)) {
    return <RailIdentity title={name} cover={cover} action={action} />;
  }

  const collectionCount = isActionError(collections) ? 0 : collections.length;
  const trackCount = isActionError(counts) ? 0 : counts.activeTracks;

  return (
    <>
      <RailIdentity
        title={name}
        cover={cover}
        action={action}
        subtitle={`${pluralizeCount(
          collectionCount,
          "collection"
        )} · ${pluralizeCount(trackCount, "track")}`}
      />
      {/* The byline, a line above on a phone, says the same. */}
      <RailBlock grid className="phone:hidden">
        <div>
          <RailLabel>COLLECTIONS</RailLabel>
          <MetadataItem>
            {projectId != null ? (
              <AppLink
                href={hrefFromParsedRoute(
                  { kind: "collection-all" },
                  projectId
                )}
                className="motion-ink hover:text-art hover:underline coarse:inline-flex coarse:min-h-11 coarse:items-center"
              >
                {collectionCount}
              </AppLink>
            ) : (
              collectionCount
            )}
          </MetadataItem>
        </div>
        <div>
          <RailLabel>TRACKS</RailLabel>
          <MetadataItem>
            {projectId != null ? (
              <AppLink
                href={hrefFromParsedRoute({ kind: "track-all" }, projectId)}
                className="motion-ink hover:text-art hover:underline coarse:inline-flex coarse:min-h-11 coarse:items-center"
              >
                {trackCount}
              </AppLink>
            ) : (
              trackCount
            )}
          </MetadataItem>
        </div>
      </RailBlock>
    </>
  );
}
