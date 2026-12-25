"use client";

import { EntityContextMenu } from "@/components/entity-menu/EntityContextMenu";
import { AppLink } from "@/components/navigation/AppLink";
import { PlayAffordance } from "@/components/music-player/PlayAffordance";
import { TABLE_THUMB_WIDTH } from "@/components/tables/columns";
import { hrefFromParsedRoute, imageUrl } from "@/lib/utils";
import type { Status } from "@workspace/api/api";
import { useFormat } from "@workspace/ui/components/format-provider";
import {
  Row,
  RowMain,
  RowMeta,
  RowTitle,
} from "@workspace/ui/components/layout/rows";
import { rowPlay, TrackCell } from "@workspace/ui/components/table";
import { renderToPlayable, type TodayRender } from "./playable";
import { versionsLabel } from "./today-copy";

/**
 * One track with new audio: the versions it gained, who added them and when.
 * Its play control plays the newest of them, not the track's primary, and the
 * row reads the same for a viewer as for a member: it has no edit or delete.
 */
export function RenderRow({
  row,
  projectId,
  viewerId,
  statuses,
}: {
  row: TodayRender;
  projectId: number;
  /** Who is reading, whose own uploads need no name on them. */
  viewerId: string | null;
  /** What "Set status" offers, for an editor. */
  statuses?: readonly Status[];
}) {
  const format = useFormat();
  const title = row.owner?.title ?? row.asset.name;
  const meta = [
    versionsLabel(row.versions),
    row.addedBy && row.addedBy.id !== viewerId && `by ${row.addedBy.name}`,
    format.relative(row.createdAt),
  ].filter(Boolean);

  const href = hrefFromParsedRoute(
    { kind: "track", trackId: row.trackId },
    projectId
  );

  return (
    <EntityContextMenu
      entity={{ kind: "track", id: row.trackId, title, href, statuses }}
    >
      <Row>
        <TrackCell
          size="lg"
          className="flex-1"
          image={imageUrl(row.owner?.artwork?.assetPath, TABLE_THUMB_WIDTH)}
        >
          <RowMain>
            <AppLink href={href} className="block min-w-0">
              <RowTitle>{title}</RowTitle>
            </AppLink>
            <RowMeta>{meta.join(" · ")}</RowMeta>
          </RowMain>
        </TrackCell>
        <PlayAffordance
          kind="track"
          id={row.trackId}
          title={title}
          playable={renderToPlayable(row)}
          className={rowPlay}
        />
      </Row>
    </EntityContextMenu>
  );
}
