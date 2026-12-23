"use client";

import { AppLink } from "@/components/navigation/AppLink";
import { hrefFromParsedRoute } from "@/lib/utils";
import { Input } from "@workspace/ui/components/input";
import {
  Row,
  RowMain,
  RowMeta,
  RowTitle,
  Rows,
} from "@workspace/ui/components/layout/rows";
import { useMemo, useState } from "react";

export type ProjectRepoItem = {
  id: number;
  name: string;
  lastPushAt: string | null;
  totalBytes: number;
  meta: string;
};

type RepoSort = "recent" | "name" | "size";

function pushTime(value: string | null): number {
  if (!value) return -1;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? -1 : ms;
}

export function ProjectReposList({
  projectId,
  repos,
}: {
  projectId: number;
  repos: readonly ProjectRepoItem[];
}) {
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<RepoSort>("recent");

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = q
      ? repos.filter((repo) => repo.name.toLowerCase().includes(q))
      : [...repos];

    filtered.sort((a, b) => {
      if (sort === "name") return a.name.localeCompare(b.name);
      if (sort === "size") {
        return b.totalBytes - a.totalBytes || a.name.localeCompare(b.name);
      }
      return (
        pushTime(b.lastPushAt) - pushTime(a.lastPushAt) ||
        a.name.localeCompare(b.name)
      );
    });
    return filtered;
  }, [repos, query, sort]);

  return (
    <div className="flex flex-col gap-3">
      {repos.length > 1 && (
        <div className="flex flex-wrap items-center gap-2">
          <Input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search repositories…"
            aria-label="Search repositories"
            className="h-8 max-w-xs flex-1 text-small coarse:min-h-11 coarse:text-lead"
          />
          <select
            value={sort}
            onChange={(event) => setSort(event.target.value as RepoSort)}
            aria-label="Sort repositories"
            className="h-8 rounded-(--radius) border border-rule bg-paper px-2.5 text-small text-ink outline-hidden focus-visible:border-ink-soft coarse:min-h-11 coarse:text-lead"
          >
            <option value="recent">Recent</option>
            <option value="name">Name</option>
            <option value="size">Size</option>
          </select>
          {query.trim().length > 0 && (
            <span className="font-mono text-micro text-ink-soft tabular-nums">
              {visible.length} of {repos.length}
            </span>
          )}
        </div>
      )}
      {visible.length === 0 ? (
        <p className="border-t border-rule py-4 text-small text-ink-soft">
          No repositories match.
        </p>
      ) : (
        <Rows className="border-b border-rule">
          {visible.map((repo) => (
            <Row
              key={repo.id}
              as={AppLink}
              href={hrefFromParsedRoute(
                { kind: "repo", repoId: repo.id },
                projectId
              )}
            >
              <RowMain>
                <RowTitle title={repo.name}>{repo.name}</RowTitle>
                <RowMeta>{repo.meta}</RowMeta>
              </RowMain>
            </Row>
          ))}
        </Rows>
      )}
    </div>
  );
}
