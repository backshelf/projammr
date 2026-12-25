import type { ProjectToday } from "@workspace/api/api";
import {
  type ActionError,
  isActionError,
} from "@workspace/api/lib/action-result";
import { Arrive } from "@workspace/ui/components/layout/arrive";
import { Rows } from "@workspace/ui/components/layout/rows";
import { SectionHead } from "@workspace/ui/components/layout/section-head";
import { cachedStatuses } from "@/lib/server-data";
import { ContinueRow } from "./ContinueRow";

/**
 * What was worked on last, newest first, each a press from the track and from
 * the set it was saved in. Renders nothing when nobody has worked on anything
 * yet or the read failed.
 */
export async function ContinueSection({
  projectId,
  today,
  canEdit = false,
}: {
  projectId: number;
  today: Promise<ProjectToday | ActionError>;
  canEdit?: boolean;
}) {
  const [result, statuses] = await Promise.all([
    today,
    cachedStatuses(projectId),
  ]);
  if (isActionError(result) || result.recentWork.length === 0) return null;

  return (
    <Arrive>
      <section>
        <SectionHead>CONTINUE</SectionHead>
        <Rows>
          {result.recentWork.map((work) => (
            <ContinueRow
              key={`${work.kind}:${work.id}`}
              work={work}
              projectId={projectId}
              statuses={
                canEdit && !isActionError(statuses) ? statuses : undefined
              }
            />
          ))}
        </Rows>
      </section>
    </Arrive>
  );
}
