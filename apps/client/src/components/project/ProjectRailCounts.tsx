import { MetadataItem } from "@workspace/ui/components/layout/metadata-item";
import {
  RailBlock,
  RailIdentity,
  RailLabel,
} from "@workspace/ui/components/layout/rail";
import { pluralizeCount } from "@workspace/session-diff/format";
import { ActionError, CollectionSummary, TracksPage } from "@workspace/api/api";
import { isActionError } from "@workspace/api/lib/action-result";
import type { ReactNode } from "react";

export async function ProjectRailCounts({
  name,
  cover,
  action,
  collectionsPromise,
  trackCountPromise,
}: {
  name: string;
  cover?: ReactNode;
  action?: ReactNode;
  collectionsPromise: Promise<CollectionSummary[] | ActionError>;
  trackCountPromise: Promise<TracksPage | ActionError>;
}) {
  const [collections, tracksPage] = await Promise.all([
    collectionsPromise,
    trackCountPromise,
  ]);

  if (isActionError(collections) && isActionError(tracksPage)) {
    return <RailIdentity title={name} cover={cover} action={action} />;
  }

  const collectionCount = isActionError(collections) ? 0 : collections.length;
  const trackCount = isActionError(tracksPage) ? 0 : tracksPage.rowCount;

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
      <RailBlock grid>
        <div>
          <RailLabel>COLLECTIONS</RailLabel>
          <MetadataItem>{collectionCount}</MetadataItem>
        </div>
        <div>
          <RailLabel>TRACKS</RailLabel>
          <MetadataItem>{trackCount}</MetadataItem>
        </div>
      </RailBlock>
    </>
  );
}
