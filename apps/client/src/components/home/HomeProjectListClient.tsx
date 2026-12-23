"use client";

import { AppLink } from "@/components/navigation/AppLink";
import { ArchivedCountNote } from "@/components/project/ProjectStats";
import { hrefFromParsedRoute, imageUrl } from "@/lib/utils";
import { pluralizeCount } from "@workspace/session-diff/format";
import { Input } from "@workspace/ui/components/input";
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
  activityAt: string;
  relativeActivity: string;
};

type ProjectSort = "recent" | "name" | "tracks";

function timeMs(value: string): number {
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? 0 : ms;
}

export function HomeProjectListClient({
  projects,
}: {
  projects: readonly HomeProjectItem[];
}) {
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<ProjectSort>("recent");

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
          <select
            value={sort}
            onChange={(event) => setSort(event.target.value as ProjectSort)}
            aria-label="Sort projects"
            className="h-8 rounded-(--radius) border border-rule bg-paper px-2.5 text-small text-ink outline-hidden focus-visible:border-ink-soft coarse:min-h-11 coarse:text-lead"
          >
            <option value="recent">Recent</option>
            <option value="name">Name</option>
            <option value="tracks">Tracks</option>
          </select>
          {query.trim().length > 0 && (
            <span className="font-mono text-micro text-ink-soft tabular-nums">
              {visible.length} of {projects.length}
            </span>
          )}
        </div>
      )}
      {visible.length === 0 ? (
        <p className="border-t border-rule py-6 text-small text-ink-soft">
          No projects match.
        </p>
      ) : (
        <Rows className="border-b border-rule">
          {visible.map((project) => (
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
            </Row>
          ))}
        </Rows>
      )}
    </div>
  );
}
