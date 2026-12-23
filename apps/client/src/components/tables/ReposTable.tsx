"use client";

import { AppLink } from "@/components/navigation/AppLink";
import { MachineLink } from "@/components/repo/LastPush";
import { useSetting } from "@/lib/settings/provider";
import { hrefFromParsedRoute } from "@/lib/utils";
import { ChevronRight } from "@backshelf/icons";
import type { Repo } from "@workspace/api/api";
import { Formatted } from "@workspace/ui/components/format-provider";
import { useHydrated } from "@workspace/ui/hooks/use-hydrated";
import { useIsMobile } from "@workspace/ui/hooks/use-mobile";
import { useMemo } from "react";

import {
  countColumn,
  relativeDateColumn,
  textColumn,
  titleColumn,
} from "./columns";
import { useDataTable } from "./data-table-context";
import { createAppColumnHelper } from "./data-table-hook";
import { DataTable } from "./DataTable";

const columnHelper = createAppColumnHelper<Repo>();

/** How many branches a repo's sets hold between them. */
export const branchCount = (repo: Pick<Repo, "sets">) =>
  repo.sets.reduce((count, set) => count + set.branches.length, 0);

function getColumns(projectId: number, viewerId: string | null) {
  return columnHelper.columns([
    titleColumn(columnHelper, {
      id: "name",
      header: "Name",
      title: (row) => row.name,
      href: (row) =>
        hrefFromParsedRoute({ kind: "repo", repoId: row.id }, projectId),
    }),
    countColumn(columnHelper, {
      id: "sets",
      header: "Sets",
      value: (row) => row.sets.length,
      size: 88,
      hideSortIndicator: true,
    }),
    countColumn(columnHelper, {
      id: "branches",
      header: "Branches",
      value: branchCount,
      size: 112,
      hideSortIndicator: true,
    }),
    relativeDateColumn(columnHelper, {
      id: "lastPush",
      header: "Last Push",
      value: (row) => row.lastPushAt,
      size: 144,
    }),
    textColumn(columnHelper, {
      id: "machine",
      header: "Machine",
      value: (row) => row.lastPushMachine?.name,
      size: 160,
      display: (row) =>
        row.lastPushMachine ? (
          <MachineLink machine={row.lastPushMachine} viewerId={viewerId} />
        ) : (
          <span className="text-ink-soft">—</span>
        ),
    }),
    textColumn(columnHelper, {
      id: "storage",
      header: "Storage",
      value: (row) => row.storage.setBytes + row.storage.sampleBytes,
      size: 120,
      className: "text-right tabular-nums",
      display: (row, format) =>
        format.bytes(row.storage.setBytes + row.storage.sampleBytes, 1),
    }),
  ]);
}

function ReposMobileCards({
  projectId,
  viewerId,
}: {
  projectId: number;
  viewerId: string | null;
}) {
  const { topLevelRows, emptyText } = useDataTable<Repo>();

  if (topLevelRows.length === 0) {
    return (
      <p className="py-8 text-center text-small text-ink-soft">{emptyText}</p>
    );
  }

  return (
    <div
      role="list"
      aria-label="Repositories"
      data-slot="repos-mobile-cards"
      className="divide-y divide-rule border-t border-b border-rule"
    >
      {topLevelRows.map((row) => {
        const repo = row.original;
        const href = hrefFromParsedRoute(
          { kind: "repo", repoId: repo.id },
          projectId
        );
        const sets = repo.sets.length;
        const branches = branchCount(repo);
        const totalBytes = repo.storage.setBytes + repo.storage.sampleBytes;

        return (
          <div
            key={repo.id}
            role="listitem"
            className="flex items-start gap-2 bg-paper py-3"
          >
            <div className="min-w-0 flex-1 space-y-1">
              <AppLink
                href={href}
                className="block truncate text-body font-medium text-ink underline-offset-4 hover:underline"
              >
                {repo.name}
              </AppLink>

              <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 font-mono text-micro text-ink-soft tabular-nums">
                <span>
                  {sets} {sets === 1 ? "set" : "sets"}
                </span>
                <span aria-hidden className="text-ink-faint">
                  ·
                </span>
                <span>
                  {branches} {branches === 1 ? "branch" : "branches"}
                </span>
                <span aria-hidden className="text-ink-faint">
                  ·
                </span>
                <span>
                  <Formatted>
                    {(format) => format.bytes(totalBytes, 1)}
                  </Formatted>
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-small text-ink-soft">
                <span>
                  <Formatted>
                    {(format) =>
                      repo.lastPushAt ? (
                        <time
                          dateTime={repo.lastPushAt}
                          title={format.dateTime(repo.lastPushAt)}
                        >
                          {format.relative(repo.lastPushAt)}
                        </time>
                      ) : (
                        "—"
                      )
                    }
                  </Formatted>
                </span>
                <span aria-hidden className="text-ink-faint">
                  ·
                </span>
                <span className="truncate">
                  {repo.lastPushMachine ? (
                    <MachineLink
                      machine={repo.lastPushMachine}
                      viewerId={viewerId}
                    />
                  ) : (
                    "—"
                  )}
                </span>
              </div>
            </div>

            <AppLink
              href={href}
              aria-label={`Open ${repo.name}`}
              className="inline-flex size-11 shrink-0 items-center justify-center rounded-md text-ink-soft hover:text-ink"
            >
              <ChevronRight className="size-4" aria-hidden />
            </AppLink>
          </div>
        );
      })}
    </div>
  );
}

/**
 * The dit repositories holding a set of the page's tracks. Repo is not an
 * entity kind, so this is a `DataTable` directly (the `AssetsTable` route) with
 * nothing to delete or peek: a row's name opens the repo page, and its machine
 * opens that machine's row in Settings when the machine is the viewer's.
 */
export function ReposTable({
  repos,
  projectId,
  viewerId,
}: {
  repos: Repo[];
  projectId: number;
  /** The signed-in user, whose own machines link; `null` links none. */
  viewerId: string | null;
}) {
  const columns = useMemo(
    () => getColumns(projectId, viewerId),
    [projectId, viewerId]
  );
  const pinnedIdentityColumn = useSetting("tables.pinnedIdentityColumn");
  const hydrated = useHydrated();
  const isMobile = useIsMobile();
  const showDesktop = !hydrated || !isMobile;
  const showMobile = !hydrated || isMobile;

  return (
    <DataTable
      data={repos}
      columns={columns}
      emptyText="No repositories."
      pinnedColumnId={pinnedIdentityColumn ? "name" : undefined}
      entityLabel="repository"
    >
      {showDesktop && (
        <div className="hidden md:block">
          <DataTable.Grid />
        </div>
      )}
      {showMobile && (
        <div className="md:hidden">
          <ReposMobileCards projectId={projectId} viewerId={viewerId} />
        </div>
      )}
    </DataTable>
  );
}
