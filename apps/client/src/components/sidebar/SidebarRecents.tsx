"use client";

import type { MenuEntity } from "@/components/entity-menu/EntityContextMenu";
import { usePins } from "@/components/pins/PinsProvider";
import {
  RecentlyEdited,
  ShowAllItem,
  type RecentItem,
} from "@/components/sidebar/RecentlyEdited";
import { SidebarCollectionItem } from "@/components/sidebar/SidebarCollectionItem";
import { SidebarEntityItem } from "@/components/sidebar/SidebarEntityItem";
import {
  orderCollections,
  recentNotes,
  recentTracks,
  type PinnedItem,
} from "@/components/sidebar/sidebar-lists";
import { distinctArtwork } from "@/lib/art";
import { useShellPolicy } from "@/lib/policies/provider";
import { hrefFromParsedRoute } from "@/lib/utils";
import type { CollectionSummary, TrackSummary } from "@workspace/api/api";
import { useFormat } from "@workspace/ui/components/format-provider";
import { SidebarMenu } from "@workspace/ui/components/sidebar";

type RecentTrack = Pick<
  TrackSummary,
  "id" | "title" | "artwork" | "archivedAt" | "lastSaveAt" | "hasPlayableAudio"
>;

const trackEntity = (
  {
    id,
    title,
    hasPlayableAudio,
  }: Pick<TrackSummary, "id" | "title" | "hasPlayableAudio">,
  projectId: number
): MenuEntity => ({
  kind: "track",
  id,
  title,
  noAudio: !hasPlayableAudio,
  href: hrefFromParsedRoute({ kind: "track", trackId: id }, projectId),
});

const collectionEntity = (
  { id, title, hasPlayableAudio }: CollectionSummary,
  projectId: number
): MenuEntity => ({
  kind: "collection",
  id,
  title,
  noAudio: !hasPlayableAudio,
  href: hrefFromParsedRoute(
    { kind: "collection", collectionId: id },
    projectId
  ),
});

type ListProps = { hrefAll: string; allLabel: string };

/**
 * The sidebar's recents and collection lists. The server hands each one its
 * whole list; the count, the skipping of archived items and the collection
 * order come from the shell policy here, so a change to the setting applies
 * at once instead of on the next server render.
 */
export function SidebarRecentTracks({
  tracks,
  projectId,
  projectImage = null,
  hrefAll,
  allLabel,
}: ListProps & {
  tracks: RecentTrack[];
  projectId: number;
  projectImage?: string | null;
}) {
  const policy = useShellPolicy();
  const format = useFormat();
  const pins = usePins();
  const recent = recentTracks(
    tracks.filter(
      ({ id, archivedAt }) =>
        // An archived track is not under Pinned, so it keeps its place here.
        archivedAt !== null || !pins?.isPinned({ kind: "track", id })
    ),
    policy
  );
  if (tracks.length === 0) return null;

  return (
    <SidebarMenu>
      {recent.map((track) => (
        <SidebarEntityItem
          key={track.id}
          entity={trackEntity(track, projectId)}
          swatch={distinctArtwork(track.artwork, projectImage)}
          hoverTitle={
            track.lastSaveAt
              ? `${track.title} · Last save ${format.relative(track.lastSaveAt)}`
              : track.title
          }
        />
      ))}
      <ShowAllItem href={hrefAll} label={allLabel} />
    </SidebarMenu>
  );
}

/** What the viewer pinned in this project, in the order they pinned it. */
export function SidebarPinned({
  pinned,
  projectId,
  projectImage = null,
}: {
  pinned: PinnedItem[];
  projectId: number;
  projectImage?: string | null;
}) {
  return (
    <SidebarMenu>
      {pinned.map((item) => (
        <SidebarEntityItem
          key={`${item.kind}-${item.row.id}`}
          entity={
            item.kind === "track"
              ? trackEntity(item.row, projectId)
              : collectionEntity(item.row, projectId)
          }
          swatch={distinctArtwork(item.row.artwork, projectImage)}
        />
      ))}
    </SidebarMenu>
  );
}

export function SidebarRecentNotes({
  notes,
  ...list
}: ListProps & { notes: (RecentItem & { updatedAt: string })[] }) {
  const items = recentNotes(notes, useShellPolicy());
  return <RecentlyEdited items={items} {...list} />;
}

export function SidebarCollections({
  collections,
  projectId,
  projectImage = null,
}: {
  collections: CollectionSummary[];
  projectId: number;
  projectImage?: string | null;
}) {
  const { sidebarCollectionOrder } = useShellPolicy();
  return (
    <SidebarMenu>
      {orderCollections(collections, sidebarCollectionOrder).map(
        (collection) => (
          <SidebarCollectionItem
            key={collection.id}
            collection={collection}
            projectId={projectId}
            swatch={distinctArtwork(collection.artwork, projectImage)}
            projectImage={projectImage}
          />
        )
      )}
    </SidebarMenu>
  );
}
