"use client";

import { EntityContextMenu } from "@/components/entity-menu/EntityContextMenu";
import { PlayAffordance } from "@/components/music-player/PlayAffordance";
import { AppLink } from "@/components/navigation/AppLink";
import { TABLE_THUMB_WIDTH } from "@/components/tables/columns";
import { hrefFromParsedRoute, imageUrl } from "@/lib/utils";
import type { ListTrack, Status } from "@workspace/api/api";
import {
  Row,
  RowMain,
  RowMeta,
  RowTitle,
} from "@workspace/ui/components/layout/rows";
import { StatusChip } from "@workspace/ui/components/status-chip";
import { rowPlay, TrackCell } from "@workspace/ui/components/table";

/** One of the project's tracks: its latest version, where it is kept, its
 *  status, and a play control. */
export function TrackRow({
  track,
  projectId,
  statuses,
}: {
  track: ListTrack;
  projectId: number;
  /** What "Set status" offers, for an editor. */
  statuses?: readonly Status[];
}) {
  const href = hrefFromParsedRoute(
    { kind: "track", trackId: track.id },
    projectId
  );
  const meta = [
    track.latestVersion === null ? "No audio yet" : `v${track.latestVersion}`,
    track.collections.map((collection) => collection.title).join(", ") ||
      "Not in a collection",
  ];

  return (
    <EntityContextMenu
      entity={{
        kind: "track",
        id: track.id,
        title: track.title,
        href,
        noAudio: !track.hasPlayableAudio,
        statuses,
      }}
    >
      <Row className="flex-wrap gap-x-3 gap-y-1.5">
        <TrackCell
          size="lg"
          image={imageUrl(
            track.image ??
              track.collections.find((collection) => collection.image)?.image,
            TABLE_THUMB_WIDTH
          )}
          className="min-w-0 flex-1 basis-44"
        >
          <RowMain>
            <AppLink href={href} className="block min-w-0">
              <RowTitle>{track.title}</RowTitle>
            </AppLink>
            <RowMeta>{meta.join(" · ")}</RowMeta>
          </RowMain>
        </TrackCell>
        {track.status && (
          <StatusChip
            colour={track.status.colourHex}
            percentage={track.status.percentage}
          >
            {track.status.name}
          </StatusChip>
        )}
        <PlayAffordance
          kind="track"
          id={track.id}
          title={track.title}
          noAudio={!track.hasPlayableAudio}
          className={rowPlay}
        />
      </Row>
    </EntityContextMenu>
  );
}
