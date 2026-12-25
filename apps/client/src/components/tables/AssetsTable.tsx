"use client";

import { ATTACHED_KIND, nameUses } from "@/components/attachments/asset-uses";
import { AppLink } from "@/components/navigation/AppLink";
import { type BulkSelection, selectedIdsOf } from "@/entities/api";
import { useMutate } from "@/hooks/use-mutate";
import { bulkDeleteAssets } from "@/lib/asset-mutations";
import { getAssetsPage } from "@/lib/asset-queries";
import { useSetting } from "@/lib/settings/provider";
import type { TableSearchParams } from "@/lib/table-params";
import { hrefFromParsedRoute } from "@/lib/utils";
import { Formatted } from "@workspace/ui/components/format-provider";
import type { AssetAttachment, AssetWithContext } from "@workspace/api/api";
import { isActionError } from "@workspace/api/lib/action-result";
import {
  Avatar,
  AvatarFallback,
  AvatarImage,
} from "@workspace/ui/components/avatar";
import { Button } from "@workspace/ui/components/button";
import { useHydrated } from "@workspace/ui/hooks/use-hydrated";
import { useIsMobile } from "@workspace/ui/hooks/use-mobile";
import { LABEL } from "@workspace/ui/lib/shell";
import { cn } from "@workspace/ui/lib/utils";
import { useCallback, useMemo } from "react";

import { AssetRowActions } from "./AssetRowActions";
import { ACTION_COLUMN_SIZE, dateTimeColumn, idColumn } from "./columns";
import { useDataTable } from "./data-table-context";
import { createAppColumnHelper } from "./data-table-hook";
import { DataTable, usePageTableState } from "./DataTable";
import { OverflowChipList } from "./OverflowChipList";
import { LoadMoreRetry } from "./parts/LoadMoreRetry";

const columnHelper = createAppColumnHelper<AssetWithContext>();

/** The file's extension, upper-cased — "WAV" reads better than "audio/x-wav". */
function extensionOf(name: string) {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toUpperCase() : "—";
}

function attachmentHref(attachment: AssetAttachment, projectId: number) {
  switch (attachment.kind) {
    case "track":
      return hrefFromParsedRoute(
        { kind: "track", trackId: attachment.id },
        projectId
      );
    case "collection":
      return hrefFromParsedRoute(
        { kind: "collection", collectionId: attachment.id },
        projectId
      );
    case "session":
      return hrefFromParsedRoute(
        { kind: "session", sessionId: attachment.id },
        projectId
      );
    case "project":
      return hrefFromParsedRoute({ kind: "project" }, projectId);
  }
}

/** Names past this many are counted, since a selection can be on a great many things. */
const NAMED_USES = 10;

/** What the confirm says the files come off, by name. */
function deleteCopy(count: number, assets: readonly AssetWithContext[]) {
  const [file, comes, any] =
    count === 1
      ? ["The file", "comes", "it is a version"]
      : ["The files", "come", "any is a version"];
  const uses = [
    ...new Map(
      assets
        .flatMap((asset) => asset.attachments)
        .map((use) => [`${use.kind}-${use.id}`, use])
    ).values(),
  ];
  const more = uses.length - NAMED_USES;
  const from =
    uses.length === 0
      ? ""
      : more > 0 && count > 1
        ? `${file} ${comes} off ${nameUses(uses.slice(0, NAMED_USES))}, and ${more} more. `
        : `${file} ${comes} off ${nameUses(uses)}. `;
  const versions = uses.some((use) => use.kind === "track")
    ? `If ${any} of a track, the version goes too, with its comments. `
    : "";
  return { description: `${from}${versions}This cannot be undone.` };
}

/** What a file hangs off, by name and kind: a track and its set often share a name. */
function AttachedTo({
  attachment,
  projectId,
}: {
  attachment: AssetAttachment;
  projectId: number;
}) {
  return (
    <span className="flex max-w-56 min-w-0 items-baseline gap-1.5 text-small">
      <AppLink
        href={attachmentHref(attachment, projectId)}
        title={attachment.title}
        className="min-w-0 truncate text-ink-soft underline-offset-4 hover:text-ink hover:underline"
      >
        {attachment.title}
      </AppLink>
      <span className="shrink-0 text-micro text-ink-soft">
        {ATTACHED_KIND[attachment.kind]}
      </span>
    </span>
  );
}

function getColumns(projectId: number) {
  return columnHelper.columns([
    columnHelper.display({
      id: "actions",
      ...ACTION_COLUMN_SIZE,
      cell: (info) => (
        <AssetRowActions asset={info.row.original} projectId={projectId} />
      ),
    }),
    idColumn(columnHelper),
    columnHelper.accessor((row) => row.name, {
      id: "name",
      header: "Name",
      enableHiding: false,
      size: 320,
      cell: (info) => (
        <span className="block truncate text-body" title={info.getValue()}>
          {info.getValue()}
        </span>
      ),
    }),
    columnHelper.accessor((row) => extensionOf(row.name), {
      id: "format",
      header: "Format",
      // Not a server sort key: sorting by it would move the URL and change
      // nothing about the rows that come back.
      enableSorting: false,
      size: 96,
      cell: (info) => (
        <span className="font-mono text-micro text-ink-soft">
          {info.getValue()}
        </span>
      ),
    }),
    columnHelper.accessor((row) => row.size, {
      id: "size",
      header: "Size",
      size: 112,
      cell: (info) => (
        <span className="block text-right font-mono text-micro tabular-nums">
          <Formatted>{(format) => format.bytes(info.getValue())}</Formatted>
        </span>
      ),
    }),
    columnHelper.accessor(
      (row) => row.attachments.map((a) => a.title).join(", "),
      {
        id: "attachedTo",
        header: "Attached To",
        // Not a server sort key: sorting by it would move the URL and change
        // nothing about the rows that come back.
        enableSorting: false,
        size: 240,
        cell: (info) => {
          const { attachments } = info.row.original;
          if (attachments.length === 0)
            return <span className="text-ink-soft">Unattached</span>;
          return (
            <OverflowChipList
              items={attachments}
              getKey={(attachment) => `${attachment.kind}-${attachment.id}`}
              overflowLabel="attachments"
              listClassName="gap-x-3"
              renderItem={(attachment) => (
                <AttachedTo attachment={attachment} projectId={projectId} />
              )}
            />
          );
        },
      }
    ),
    columnHelper.accessor((row) => row.uploadedBy?.name ?? undefined, {
      id: "uploadedBy",
      header: "Uploaded By",
      // Not a server sort key: sorting by it would move the URL and change
      // nothing about the rows that come back.
      enableSorting: false,
      size: 180,
      cell: (info) => {
        const user = info.row.original.uploadedBy;
        if (!user) return <span className="text-ink-soft">—</span>;
        return (
          <span className="flex min-w-0 items-center gap-2">
            <Avatar className="size-5">
              {user.image && <AvatarImage src={user.image} alt="" />}
              <AvatarFallback className="text-micro">
                {user.name.slice(0, 1).toUpperCase()}
              </AvatarFallback>
            </Avatar>
            <span className="truncate">{user.name}</span>
          </span>
        );
      },
    }),
    dateTimeColumn(columnHelper, {
      id: "createdAt",
      header: "Uploaded",
      value: (row) => row.createdAt,
    }),
  ]);
}

function AssetsMobileCards({ projectId }: { projectId: number }) {
  const {
    topLevelRows,
    emptyText,
    enableSelection,
    selectMode,
    exitSelectMode,
    loaded,
    loadMore,
    retryLoad,
  } = useDataTable<AssetWithContext>();

  if (topLevelRows.length === 0) {
    return (
      <p className="py-8 text-center text-small text-ink-soft">{emptyText}</p>
    );
  }

  const selecting = enableSelection && selectMode;

  return (
    <div
      data-slot="assets-mobile-cards"
      className={cn("border-t border-rule", selecting && "pb-20")}
    >
      {selecting && (
        <div className="flex min-h-11 items-center justify-between gap-2 border-b border-rule py-1.5">
          <span className={cn(LABEL, "text-ink-soft")}>Select</span>
          <Button
            variant="ghost"
            size="sm"
            className="coarse:min-h-11"
            onClick={exitSelectMode}
          >
            Done
          </Button>
        </div>
      )}

      <div role="list" aria-label="Files" className="divide-y divide-rule">
        {topLevelRows.map((row) => {
          const asset = row.original;
          const formatLabel = extensionOf(asset.name);
          const selected = row.getIsSelected();

          return (
            <div
              key={asset.id}
              role="listitem"
              className="flex items-start gap-3 bg-paper py-3"
            >
              {selecting && (
                <label className="flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center justify-center">
                  <input
                    type="checkbox"
                    className="size-5 accent-[var(--art)]"
                    aria-label={`Select file ${asset.name}`}
                    checked={selected}
                    onChange={() => row.toggleSelected()}
                  />
                </label>
              )}

              <div className="min-w-0 flex-1 space-y-1">
                <p className="truncate text-body font-medium text-ink">
                  {asset.name}
                </p>

                <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 font-mono text-micro text-ink-soft tabular-nums">
                  <span>{formatLabel}</span>
                  <span aria-hidden className="text-ink-faint">
                    ·
                  </span>
                  <span>
                    <Formatted>
                      {(format) => format.bytes(asset.size)}
                    </Formatted>
                  </span>
                  <span aria-hidden className="text-ink-faint">
                    ·
                  </span>
                  <Formatted>
                    {(format) => (
                      <time
                        dateTime={asset.createdAt}
                        title={format.dateTime(asset.createdAt)}
                      >
                        {format.relative(asset.createdAt)}
                      </time>
                    )}
                  </Formatted>
                </div>

                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-small text-ink-soft">
                  {asset.attachments.length === 0 ? (
                    <span className="text-ink-faint">Unattached</span>
                  ) : (
                    <OverflowChipList
                      items={asset.attachments}
                      getKey={(attachment) =>
                        `${attachment.kind}-${attachment.id}`
                      }
                      overflowLabel="attachments"
                      className="w-auto min-w-40 flex-1"
                      listClassName="gap-x-3"
                      renderItem={(attachment) => (
                        <AttachedTo
                          attachment={attachment}
                          projectId={projectId}
                        />
                      )}
                    />
                  )}
                  {asset.uploadedBy && (
                    <span className="truncate text-micro text-ink-faint">
                      · {asset.uploadedBy.name}
                    </span>
                  )}
                </div>
              </div>

              {!selecting && (
                <div className="shrink-0">
                  <AssetRowActions asset={asset} projectId={projectId} />
                </div>
              )}
            </div>
          );
        })}
      </div>

      {loaded.state === "error" && (
        <div className="py-3">
          <LoadMoreRetry onRetry={() => void retryLoad()} />
        </div>
      )}

      {loaded.hasMore && loaded.state !== "error" && (
        <div className="border-t border-rule py-3">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="min-h-11 w-full"
            disabled={loaded.state === "loading"}
            onClick={() => void loadMore()}
          >
            {loaded.state === "loading" ? "Loading…" : "Load more"}
          </Button>
        </div>
      )}
    </div>
  );
}

export function AssetsTable({
  assets,
  rowCount,
  projectId,
}: {
  assets: AssetWithContext[];
  rowCount: number;
  projectId: number;
}) {
  const columns = useMemo(() => getColumns(projectId), [projectId]);
  const mutate = useMutate();
  const pinnedIdentityColumn = useSetting("tables.pinnedIdentityColumn");
  const hydrated = useHydrated();
  const isMobile = useIsMobile();
  const showDesktop = !hydrated || !isMobile;
  const showMobile = !hydrated || isMobile;

  const deleteAssets = useCallback(
    async (ids: number[]) => {
      const result = await mutate(bulkDeleteAssets(projectId, ids));
      return isActionError(result)
        ? { ok: false as const }
        : { ok: true as const, deleted: result.deleted };
    },
    [mutate, projectId]
  );

  const onBulkDelete = useCallback(
    (selection: BulkSelection) => deleteAssets(selectedIdsOf(selection) ?? []),
    [deleteAssets]
  );

  const rowActions = useMemo(
    () => ({
      label: (row: AssetWithContext) => row.name,
      onDelete: async (id: number) => deleteAssets([id]),
    }),
    [deleteAssets]
  );

  // The page's own table: the server pages the rows, so its state travels in
  // the URL and the URL source navigates.
  const serverPage = useMemo(
    () => ({
      rowCount,
      selectAllMatching: false,
      load: async (page: number, view: TableSearchParams) => {
        const result = await getAssetsPage(projectId, {
          page,
          q: view.q,
          sort: view.sort,
        });
        if (isActionError(result)) throw new Error(result.error);
        return result;
      },
    }),
    [rowCount, projectId]
  );
  const urlState = usePageTableState(serverPage);

  return (
    <DataTable
      data={assets}
      columns={columns}
      initiallyHiddenColumns={["id"]}
      emptyText="No files uploaded yet."
      // Files are deleted by id, so the "select all N" escalation — which
      // hands back a filter instead of ids — has nothing to resolve to.
      serverPage={serverPage}
      pinnedColumnId={pinnedIdentityColumn ? "name" : undefined}
      enableSelection
      entityLabel="file"
      deleteKind="file"
      deleteCopy={deleteCopy}
      onBulkDelete={onBulkDelete}
      rowActions={rowActions}
      urlState={urlState}
      hotkeys="page"
    >
      <DataTable.Toolbar />

      {showDesktop && (
        <div className="hidden md:block">
          <DataTable.Grid />
        </div>
      )}
      {showMobile && (
        <div className="md:hidden">
          <AssetsMobileCards projectId={projectId} />
        </div>
      )}

      <DataTable.Paging />

      <DataTable.Selection />
    </DataTable>
  );
}
