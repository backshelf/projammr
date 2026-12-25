"use client";

import { UnreadMark } from "@/components/feedback/UnreadCount";
import { ArchivedFlag } from "@/components/track/ArchivedFlag";
import { StatusDisplay } from "@/components/status/StatusDisplay";
import {
  countColumn,
  idColumn,
  lastActivityColumn,
  labelsColumn,
  PLAY_COLUMN_SIZE,
  priorityColumn,
  relativeDateColumn,
  releaseDateColumn,
  TABLE_THUMB_WIDTH,
  textColumn,
  timestampColumns,
  titleColumn,
} from "@/components/tables/columns";
import { customFieldColumns } from "@/components/tables/custom-field-columns";
import { TableRowPlay } from "@/components/tables/TableRowPlay";
import { hrefFromParsedRoute, imageUrl, initials } from "@/lib/utils";
import type { CustomField, Label, ListCollection } from "@workspace/api/api";
import { createAppColumnHelper } from "@/components/tables/data-table-hook";

const columnHelper = createAppColumnHelper<ListCollection>();

export function collectionHref(row: ListCollection, projectId: number) {
  return hrefFromParsedRoute(
    { kind: "collection", collectionId: row.id },
    projectId
  );
}

export function collectionColumns(
  projectId: number,
  projectLabels: Label[],
  customFields: readonly CustomField[] = []
) {
  return columnHelper.columns([
    columnHelper.display({
      id: "play",
      ...PLAY_COLUMN_SIZE,
      cell: (info) => (
        <TableRowPlay
          kind="collection"
          id={info.row.original.id}
          title={info.row.original.title}
          noAudio={!info.row.original.hasPlayableAudio}
        />
      ),
    }),
    idColumn(columnHelper),
    titleColumn(columnHelper, {
      id: "title",
      header: "Title",
      title: (row) => row.title,
      href: (row) => collectionHref(row, projectId),
      image: (row) => imageUrl(row.image, TABLE_THUMB_WIDTH),
      coverText: (row) => initials(row.title),
      trailing: (row) => (
        <>
          <UnreadMark kind="collection" id={row.id} />
          {row.archivedAt !== null && <ArchivedFlag />}
        </>
      ),
    }),
    columnHelper.accessor((row) => row.status?.rank ?? null, {
      id: "status",
      header: "Status",
      meta: { exportText: (row: ListCollection) => row.status?.name ?? "" },
      cell: (info) => {
        const status = info.row.original.status;
        if (!status) return <span className="text-ink-soft">—</span>;
        return <StatusDisplay status={status} variant="chip" />;
      },
    }),
    countColumn(columnHelper, {
      id: "trackCount",
      header: "Tracks",
      size: 104,
      value: (row) => row.tracks.length,
    }),
    columnHelper.accessor((row) => row.finishedTrackCount, {
      id: "finishedTrackCount",
      header: "Finished",
      size: 124,
      cell: (info) => {
        const total = info.row.original.tracks.length;
        if (total === 0) return <span className="text-ink-soft">—</span>;
        return (
          <span className="tabular-nums">
            {info.getValue()} of {total}
          </span>
        );
      },
    }),
    lastActivityColumn(columnHelper),
    relativeDateColumn(columnHelper, {
      id: "lastSaveAt",
      header: "Last save",
      size: 132,
      value: (row) => row.lastSaveAt,
    }),
    releaseDateColumn(columnHelper),
    labelsColumn(columnHelper, "collection", projectLabels),
    priorityColumn(columnHelper),
    textColumn(columnHelper, {
      id: "upc",
      header: "UPC",
      value: (row) => row.upc,
    }),
    ...customFieldColumns(columnHelper, customFields),
    ...timestampColumns(columnHelper),
  ]);
}
