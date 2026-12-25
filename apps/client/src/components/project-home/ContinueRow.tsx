"use client";

import { EntityContextMenu } from "@/components/entity-menu/EntityContextMenu";
import { AppLink } from "@/components/navigation/AppLink";
import { TABLE_THUMB_WIDTH } from "@/components/tables/columns";
import { entityModule } from "@/entities";
import { hrefFromParsedRoute, imageUrl } from "@/lib/utils";
import type { ProjectToday, Status } from "@workspace/api/api";
import { useFormat } from "@workspace/ui/components/format-provider";
import {
  Row,
  RowMain,
  RowMeta,
  RowTitle,
} from "@workspace/ui/components/layout/rows";
import { StatusChip } from "@workspace/ui/components/status-chip";
import { TrackCell } from "@workspace/ui/components/table";

/**
 * One thing to carry on with. Its title opens it, and "saved 2 days ago" opens
 * the set that save was made in; with a version newer than any save, it is the
 * version that is named, and the track that opens.
 */
export function ContinueRow({
  work,
  projectId,
  statuses,
}: {
  work: ProjectToday["recentWork"][number];
  projectId: number;
  /** What "Set status" offers on a track, for an editor. */
  statuses?: readonly Status[];
}) {
  const format = useFormat();
  const hrefOf = (kind: "track" | "session", id: number) =>
    hrefFromParsedRoute(entityModule(kind).pageRoute(id, {}), projectId);
  const href = hrefOf(work.kind, work.id);
  const saved =
    work.lastSave !== null &&
    Date.parse(work.lastSave.savedAt) >= Date.parse(work.workedAt)
      ? work.lastSave
      : null;

  const row = (
    <Row className="flex-wrap gap-x-3 gap-y-1.5">
      <TrackCell
        size="lg"
        image={imageUrl(work.artwork?.assetPath, TABLE_THUMB_WIDTH)}
        className="min-w-0 flex-1 basis-44"
      >
        <RowMain>
          <AppLink href={href} className="block min-w-0">
            <RowTitle>{work.title}</RowTitle>
          </AppLink>
          <RowMeta>
            {work.kind === "session"
              ? "Set, not on a track yet"
              : (work.collection ?? "Not in a collection")}
          </RowMeta>
        </RowMain>
      </TrackCell>
      {work.status && (
        <StatusChip
          colour={work.status.colourHex}
          percentage={work.status.percentage}
        >
          {work.status.name}
        </StatusChip>
      )}
      <AppLink
        href={saved ? hrefOf("session", saved.sessionId) : href}
        title={saved ? `Open the set ${saved.sessionName}` : undefined}
        className="ml-auto inline-flex shrink-0 items-center text-micro text-ink-soft tabular-nums underline-offset-4 motion-ink hover:text-ink hover:underline coarse:min-h-11"
      >
        {saved ? "saved" : "new version"} {format.relative(work.workedAt)}
      </AppLink>
    </Row>
  );

  return work.kind === "track" ? (
    <EntityContextMenu
      entity={{
        kind: "track",
        id: work.id,
        title: work.title,
        noAudio: !work.hasPlayableAudio,
        href,
        statuses,
      }}
    >
      {row}
    </EntityContextMenu>
  ) : (
    row
  );
}
