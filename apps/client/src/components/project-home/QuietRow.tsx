"use client";

import { EntityContextMenu } from "@/components/entity-menu/EntityContextMenu";
import { AppLink } from "@/components/navigation/AppLink";
import { TABLE_THUMB_WIDTH } from "@/components/tables/columns";
import { hrefFromParsedRoute, imageUrl } from "@/lib/utils";
import type { ProjectToday, Status } from "@workspace/api/api";
import {
  Row,
  RowMain,
  RowMeta,
  RowTitle,
} from "@workspace/ui/components/layout/rows";
import { StatusChip } from "@workspace/ui/components/status-chip";
import { TrackCell } from "@workspace/ui/components/table";

/** One track gone quiet: its link, its status and how long it has been. */
export function QuietRow({
  track,
  projectId,
  quietSince,
  statuses,
}: {
  track: ProjectToday["quiet"]["tracks"][number];
  projectId: number;
  quietSince: string;
  /** What "Set status" offers, for an editor. */
  statuses?: readonly Status[];
}) {
  const href = hrefFromParsedRoute(
    { kind: "track", trackId: track.id },
    projectId
  );

  return (
    <EntityContextMenu
      entity={{
        kind: "track",
        id: track.id,
        title: track.title,
        noAudio: !track.hasPlayableAudio,
        href,
        statuses,
      }}
    >
      <Row as={AppLink} href={href} className="flex-wrap gap-x-3 gap-y-1.5">
        <TrackCell
          size="lg"
          image={imageUrl(track.artwork?.assetPath, TABLE_THUMB_WIDTH)}
          className="min-w-0 flex-1 basis-44"
        >
          <RowMain>
            <RowTitle>{track.title}</RowTitle>
            <RowMeta>{track.artists.join(", ")}</RowMeta>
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
        <span className="ml-auto shrink-0 text-micro text-ink-soft tabular-nums">
          {quietSince}
        </span>
      </Row>
    </EntityContextMenu>
  );
}
