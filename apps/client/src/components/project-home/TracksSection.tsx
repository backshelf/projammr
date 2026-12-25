import { getTracksPageForProject } from "@/actions/tracks";
import { TrackPlayList } from "@/components/music-player/PlayList";
import { AppLink } from "@/components/navigation/AppLink";
import { cachedStatuses } from "@/lib/server-data";
import { hrefFromParsedRoute } from "@/lib/utils";
import { Plus } from "@backshelf/icons";
import type { ListTrack } from "@workspace/api/api";
import { isActionError } from "@workspace/api/lib/action-result";
import { Button } from "@workspace/ui/components/button";
import { Arrive } from "@workspace/ui/components/layout/arrive";
import {
  Row,
  RowMain,
  RowMeta,
  Rows,
} from "@workspace/ui/components/layout/rows";
import { SectionHead } from "@workspace/ui/components/layout/section-head";
import { TrackRow } from "./TrackRow";

/** How many tracks the home lists before it points to the whole list. */
const SHOWN = 10;

/**
 * The project's tracks, the most recently touched first, led by those in no
 * collection: the collections above list the others, and nothing else on the
 * page would show these. Play on one carries on down them. Renders nothing in a
 * project with no tracks.
 */
export async function TracksSection({
  projectId,
  canEdit = false,
}: {
  projectId: number;
  canEdit?: boolean;
}) {
  const page = { sort: "lastActivityAt.desc", pageSize: SHOWN };
  const [loose, every, statuses] = await Promise.all([
    getTracksPageForProject(projectId, { ...page, uncollected: "true" }),
    getTracksPageForProject(projectId, page),
    cachedStatuses(projectId),
  ]);
  if (isActionError(every) || every.rows.length === 0) return null;

  const looseRows = isActionError(loose) ? [] : loose.rows;
  const lead = new Set(looseRows.map((track) => track.id));
  const tracks: ListTrack[] = [
    ...looseRows,
    ...every.rows.filter((track) => !lead.has(track.id)),
  ].slice(0, SHOWN);

  return (
    <Arrive>
      <section>
        <SectionHead
          count={every.rowCount}
          action={
            canEdit && (
              <Button
                variant="ghost"
                size="icon-sm"
                className="text-ink-soft"
                asChild
              >
                <AppLink
                  href={hrefFromParsedRoute({ kind: "track-new" }, projectId)}
                  aria-label="New track"
                >
                  <Plus size={14} />
                </AppLink>
              </Button>
            )
          }
        >
          TRACKS
        </SectionHead>
        <Rows className="border-b border-rule">
          <TrackPlayList
            projectId={projectId}
            ids={tracks.map((track) => track.id)}
          >
            {tracks.map((track) => (
              <TrackRow
                key={track.id}
                track={track}
                projectId={projectId}
                statuses={
                  canEdit && !isActionError(statuses) ? statuses : undefined
                }
              />
            ))}
          </TrackPlayList>
          {every.rowCount > tracks.length && (
            <Row
              as={AppLink}
              href={hrefFromParsedRoute({ kind: "track-all" }, projectId)}
            >
              <RowMain>
                <RowMeta>All {every.rowCount} tracks →</RowMeta>
              </RowMain>
            </Row>
          )}
        </Rows>
      </section>
    </Arrive>
  );
}
