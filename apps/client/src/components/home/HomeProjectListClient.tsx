"use client";

import { UnreadCount } from "@/components/feedback/UnreadCount";
import { AppLink } from "@/components/navigation/AppLink";
import { ArchivedCountNote } from "@/components/project/ProjectStats";
import { hrefFromParsedRoute, imageUrl } from "@/lib/utils";
import { pluralizeCount } from "@workspace/session-diff/format";
import {
  Collapsible,
  CollapsibleChevron,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@workspace/ui/components/collapsible";
import { Input } from "@workspace/ui/components/input";
import { NativeSelect } from "@workspace/ui/components/native-select";
import {
  Row,
  RowMain,
  RowMeta,
  RowTitle,
  Rows,
} from "@workspace/ui/components/layout/rows";
import { TrackCell } from "@workspace/ui/components/table";
import { useMemo, useState } from "react";

export type HomeProjectItem = {
  id: number;
  name: string;
  image: string | null;
  trackCount: number;
  archivedTrackCount: number;
  archived: boolean;
  unreadComments: number;
  activityAt: string;
  relativeActivity: string;
};

type ProjectSort = "recent" | "name" | "tracks";

function timeMs(value: string): number {
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? 0 : ms;
}

function ProjectRows({ projects }: { projects: readonly HomeProjectItem[] }) {
  return (
    <Rows className="border-b border-rule">
      {projects.map((project) => (
        <Row
          key={project.id}
          as={AppLink}
          href={hrefFromParsedRoute({ kind: "project" }, project.id)}
        >
          <TrackCell size="lg" image={imageUrl(project.image, 256) || null}>
            <RowMain>
              <RowTitle title={project.name}>{project.name}</RowTitle>
              <RowMeta>
                {pluralizeCount(project.trackCount, "track")} ·{" "}
                {project.relativeActivity}
              </RowMeta>
              <ArchivedCountNote
                live={project.trackCount}
                archived={project.archivedTrackCount}
              />
            </RowMain>
          </TrackCell>
          <UnreadCount count={project.unreadComments} className="ml-auto" />
        </Row>
      ))}
    </Rows>
  );
}

/**
 * The projects, searchable and sortable, with the archived ones folded below.
 * A search reads both, and opens the fold on the archived ones it finds.
 */
export function HomeProjectListClient({
  projects,
}: {
  projects: readonly HomeProjectItem[];
}) {
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<ProjectSort>("recent");
  const [archivedOpen, setArchivedOpen] = useState(false);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = q
      ? projects.filter((project) => project.name.toLowerCase().includes(q))
      : [...projects];

    filtered.sort((a, b) => {
      if (sort === "name") return a.name.localeCompare(b.name);
      if (sort === "tracks") {
        return b.trackCount - a.trackCount || a.name.localeCompare(b.name);
      }
      return (
        timeMs(b.activityAt) - timeMs(a.activityAt) ||
        a.name.localeCompare(b.name)
      );
    });
    return filtered;
  }, [projects, query, sort]);

  const searching = query.trim().length > 0;
  const live = visible.filter((project) => !project.archived);
  const archived = visible.filter((project) => project.archived);

  return (
    <div className="flex flex-col gap-4">
      {projects.length > 1 && (
        <div className="flex flex-wrap items-center gap-2">
          <Input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search projects…"
            aria-label="Search projects"
            className="h-8 max-w-xs flex-1 text-small coarse:min-h-11 coarse:text-lead"
          />
          <NativeSelect
            value={sort}
            onChange={(event) => setSort(event.target.value as ProjectSort)}
            aria-label="Sort projects"
          >
            <option value="recent">Recent</option>
            <option value="name">Name</option>
            <option value="tracks">Tracks</option>
          </NativeSelect>
          {searching && (
            <span className="font-mono text-micro text-ink-soft tabular-nums">
              {visible.length} of {projects.length}
            </span>
          )}
        </div>
      )}
      {live.length > 0 ? (
        <ProjectRows projects={live} />
      ) : (
        (archived.length === 0 || !searching) && (
          <p className="border-t border-rule py-6 text-small text-ink-soft">
            {searching ? "No projects match." : "Every project is archived."}
          </p>
        )
      )}
      {archived.length > 0 && (
        <Collapsible
          open={searching || archivedOpen}
          onOpenChange={setArchivedOpen}
        >
          <CollapsibleTrigger className="flex items-center gap-1.5 rounded-sm text-small text-ink-soft motion-ink hover:text-ink focus-visible:focus-ring coarse:min-h-11">
            <CollapsibleChevron />
            {pluralizeCount(archived.length, "archived project")}
          </CollapsibleTrigger>
          <CollapsibleContent>
            <div className="pt-3">
              <ProjectRows projects={archived} />
            </div>
          </CollapsibleContent>
        </Collapsible>
      )}
    </div>
  );
}
