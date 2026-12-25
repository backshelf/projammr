import { AppLink } from "@/components/navigation/AppLink";
import { hrefFromParsedRoute } from "@/lib/utils";
import { TABLE_PARAM } from "@/lib/table-params";
import type { ProjectToday } from "@workspace/api/api";
import {
  type ActionError,
  isActionError,
} from "@workspace/api/lib/action-result";
import { Arrive } from "@workspace/ui/components/layout/arrive";
import {
  Row,
  RowMain,
  RowMeta,
  Rows,
} from "@workspace/ui/components/layout/rows";
import { SectionHead } from "@workspace/ui/components/layout/section-head";
import { cachedStatuses } from "@/lib/server-data";
import { cachedEffectiveSettings } from "@/lib/settings/server";
import { quietDaysLabel, quietMoreLabel, quietSinceLabel } from "./quiet-copy";
import { QuietRow } from "./QuietRow";

/**
 * The live tracks going stale: a hairline row per track, oldest first, and a
 * trailing link to the whole list when more are quiet than the rows show.
 * Renders nothing when there are none or the read failed.
 */
export async function QuietSection({
  projectId,
  today,
  canEdit = false,
}: {
  projectId: number;
  today: Promise<ProjectToday | ActionError>;
  canEdit?: boolean;
}) {
  const [result, statuses, settings] = await Promise.all([
    today,
    cachedStatuses(projectId),
    cachedEffectiveSettings(projectId),
  ]);
  if (isActionError(result) || result.quiet.tracks.length === 0) return null;

  const quietAfterDays = settings.values["project-conventions.quietAfterDays"];
  const { tracks, total } = result.quiet;
  const moreLabel = quietMoreLabel(tracks.length, total);
  const now = new Date();

  return (
    <Arrive>
      <section>
        <SectionHead count={quietDaysLabel(quietAfterDays)}>
          GONE QUIET
        </SectionHead>
        <Rows className="border-b border-rule">
          {tracks.map((track) => (
            <QuietRow
              key={track.id}
              track={track}
              projectId={projectId}
              quietSince={quietSinceLabel(
                track.lastTouchedAt,
                now,
                quietAfterDays
              )}
              statuses={
                canEdit && !isActionError(statuses) ? statuses : undefined
              }
            />
          ))}
          {moreLabel && (
            <Row
              as={AppLink}
              href={`${hrefFromParsedRoute({ kind: "track-all" }, projectId)}?${TABLE_PARAM.sort}=lastSaveAt.asc`}
            >
              <RowMain>
                <RowMeta>{moreLabel} →</RowMeta>
              </RowMain>
            </Row>
          )}
        </Rows>
      </section>
    </Arrive>
  );
}
