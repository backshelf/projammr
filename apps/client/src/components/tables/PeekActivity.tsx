"use client";

import {
  ActivityList,
  type ActivityVocabularies,
} from "@/components/activity/ActivityList";
import { clientGetProjectFeed } from "@/lib/client-api";
import type { ProjectFeed, TableEntityKind } from "@workspace/api/api";
import { isActionError } from "@workspace/api/lib/action-result";
import { useFormat } from "@workspace/ui/components/format-provider";
import { SectionHead } from "@workspace/ui/components/layout/section-head";
import { useEffect, useState } from "react";

/** What has happened lately, not the history: that is the full page's. */
const SHOWN = 4;

/** How long a row stays open before its activity is asked for, so stepping
 *  through a list does not ask about every row passed on the way. */
const SETTLE_MS = 250;

/**
 * The latest changes to the open row and comments on it, newest first. It is
 * the one part of the panel a table row does not hold, so it is read when the
 * panel opens and drawn last, where arriving late moves nothing.
 */
export function PeekActivity({
  projectId,
  kind,
  id,
  vocabularies,
}: {
  projectId: number;
  kind: TableEntityKind;
  id: number;
  vocabularies?: ActivityVocabularies;
}) {
  const { timeZone } = useFormat();
  const [read, setRead] = useState<ProjectFeed | "failed" | null>(null);

  useEffect(() => {
    let left = false;
    const timer = setTimeout(() => {
      clientGetProjectFeed(projectId, {
        entityType: kind,
        entityId: id,
        limit: SHOWN,
        tz: timeZone,
      }).then(
        (result) => {
          if (!left) setRead(isActionError(result) ? "failed" : result);
        },
        () => {
          if (!left) setRead("failed");
        }
      );
    }, SETTLE_MS);
    return () => {
      left = true;
      clearTimeout(timer);
    };
  }, [projectId, kind, id, timeZone]);

  if (read === null) return null;
  if (read !== "failed" && read.entries.length === 0) return null;
  return (
    <section className="relative border-t border-rule px-6 py-5 phone:px-4">
      <SectionHead>Recent activity</SectionHead>
      {read === "failed" ? (
        <p className="text-small text-ink-soft">
          Couldn&apos;t load recent activity
        </p>
      ) : (
        <ActivityList
          feed={read}
          projectId={projectId}
          entityType={kind}
          entityId={id}
          vocabularies={vocabularies}
          excerpt
        />
      )}
    </section>
  );
}
