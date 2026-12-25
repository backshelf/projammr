import { saveEntries } from "@/components/work-heatmap/save-entries";
import { cachedFormatters } from "@/lib/formatters";
import { cachedStatuses } from "@/lib/server-data";
import { getCachedSession, sessionUser } from "@/lib/session";
import type { ProjectToday } from "@workspace/api/api";
import {
  isActionError,
  type ActionError,
} from "@workspace/api/lib/action-result";
import { Arrive } from "@workspace/ui/components/layout/arrive";
import { SectionHead } from "@workspace/ui/components/layout/section-head";
import { cachedEffectiveSettings } from "@/lib/settings/server";
import { NewComments } from "./NewComments";
import { NewSaves } from "./NewSaves";
import { NewVersions } from "./NewVersions";
import { newSinceLabel } from "./today-copy";

/**
 * What landed in the project since the viewer was last on this page: tracks
 * with new audio, what other people said, then raw DAW saves folded behind a
 * producer disclosure. Renders nothing when the read failed or nothing did.
 */
export async function NewSection({
  projectId,
  today,
  canEdit = true,
}: {
  projectId: number;
  today: Promise<ProjectToday | ActionError>;
  canEdit?: boolean;
}) {
  const [result, statuses, format, settings, session] = await Promise.all([
    today,
    cachedStatuses(projectId),
    cachedFormatters(projectId),
    cachedEffectiveSettings(projectId),
    getCachedSession(),
  ]);
  if (isActionError(result)) return null;

  const showSaves = canEdit && result.saves.length > 0;
  if (
    result.renders.length === 0 &&
    result.comments.length === 0 &&
    !showSaves
  ) {
    return null;
  }
  const asOf = new Date();
  const since = newSinceLabel(
    result,
    settings.values["project-conventions.todayNewHours"]
  );

  return (
    <Arrive>
      <section>
        <SectionHead
          count={
            result.sinceLastVisit
              ? `${since}, ${format.relative(result.since)}`
              : since
          }
        >
          NEW
        </SectionHead>
        {result.renders.length > 0 && (
          <NewVersions
            rows={result.renders}
            total={result.counts.renderedTracks}
            since={result.since}
            projectId={projectId}
            viewerId={sessionUser(session)?.id ?? null}
            statuses={
              canEdit && !isActionError(statuses) ? statuses : undefined
            }
          />
        )}
        {result.comments.length > 0 && (
          <NewComments
            comments={result.comments}
            total={result.counts.comments}
            projectId={projectId}
            format={format}
          />
        )}
        {showSaves && (
          <NewSaves
            entries={saveEntries(result.saves, projectId, format)}
            asOf={asOf}
          />
        )}
      </section>
    </Arrive>
  );
}
