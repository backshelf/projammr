"use client";

import { PlayAffordance } from "@/components/music-player/PlayAffordance";
import { TABLE_THUMB_WIDTH, TitleCell } from "@/components/tables/columns";
import {
  customFieldCells,
  customFieldFilterColumns,
  customFieldGroupings,
  customFieldGroupKey,
  customFieldKeys,
  customFieldSeed,
} from "@/components/tables/custom-field-parts";
import { customFieldWrites, isCustomFieldKey } from "@/fields/custom-field";
import type { NewRowConfig } from "@/components/tables/DraftRow";
import type {
  EditableCellConfig,
  FilterColumnConfig,
  TableAction,
} from "@/components/tables/generic-table-types";
import type { SubRowsConfig } from "@/components/tables/generic-table-types";
import { draftFieldsFrom } from "@/components/tables/new-row";
import {
  lastSaveField,
  releaseDateField,
} from "@/components/tables/peek-fields";
import type { PeekField, PeekRow } from "@/components/tables/PeekPanel";
import {
  PriorityBadge,
  priorityFilterColumn,
} from "@/components/tables/Priority";
import {
  collectionColumns,
  collectionHref,
} from "@/entities/collection/columns";
import { collectionApi, pageQueryOf } from "@/entities/collection/api";
import type { BulkSelection } from "@/entities/api";
import {
  archiveCollections,
  unarchiveCollections,
} from "@/entities/collection/archive";
import { duplicateRows } from "@/entities/duplicate";
import { createEntity } from "@/entities/mutations";
import type {
  EntityTableChild,
  EntityTableDefinition,
} from "@/entities/table-types";
import { defaultStatusRaw } from "@/components/forms/components/default-status";
import { useMutate } from "@/hooks/use-mutate";
import { browserApi } from "@/lib/browser-api";
import { useSetting } from "@/lib/settings/provider";
import type { MutationRouter } from "@/lib/mutation";
import { hrefFromParsedRoute, imageUrl } from "@/lib/utils";
import {
  Archive as ArchiveIcon,
  ArchiveOff,
  Copy as CopyIcon,
} from "@backshelf/icons";
import type { ListCollection } from "@workspace/api/api";
import { isActionError } from "@workspace/api/lib/action-result";
import { pluralizeCount } from "@workspace/session-diff/format";
import { rowPlay, rowPlayAlways } from "@workspace/ui/components/table";
import { useRouter } from "next/navigation";
import { useCallback, useMemo } from "react";
import { toast } from "sonner";

/** A member track's own page, outside the collection it was reached through. */
function collectionTrackHref(
  track: EntityTableChild["collection"],
  projectId: number
) {
  return hrefFromParsedRoute({ kind: "track", trackId: track.id }, projectId);
}

/** The ids `collectionToPeekRow` gives its fields — what a card's `keyFields`
 *  may name. */
type CollectionPeekFieldId = "lastSave" | "releaseDate" | "upc" | "id";

/** The card's meta line: the release date (the subtitle already shows the track count). */
export const COLLECTION_CARD_FIELDS: CollectionPeekFieldId[] = ["releaseDate"];

/** A collection's row data projected onto the peek panel's shape — shared by
 *  the table and the board view, which both open the same panel from a row. */
function collectionToPeekRow(row: ListCollection): PeekRow {
  const trackCount = row.tracks?.length ?? 0;
  const fields: (PeekField & { id: CollectionPeekFieldId })[] = [
    lastSaveField(row.lastSaveAt),
    releaseDateField(row.releaseDate),
    {
      id: "upc",
      label: "UPC",
      value: row.upc,
      mono: true,
      span: 2,
      edit: { field: "upc", type: "text", value: row.upc },
    },
    { id: "id", label: "ID", value: row.id, mono: true },
  ];
  return {
    id: row.id,
    title: row.title,
    subtitle: `${trackCount} ${trackCount === 1 ? "track" : "tracks"}`,
    image: row.image,
    priority: row.priority,
    status: row.status,
    fields,
    related: [
      {
        label: "Tracks",
        items: (row.tracks ?? []).map((t) => ({
          id: t.id,
          label: t.title,
        })),
      },
      {
        label: "Labels",
        items: (row.labels ?? []).map((l) => ({
          id: l.id,
          label: l.name,
        })),
      },
    ],
  };
}

/**
 * Duplicate, then Archive on a live collection, Unarchive on an archived one. A run of exactly
 * one id names that collection (from `rows`) in its toast.
 */
export function collectionTableActions(
  projectId: number,
  rows: ListCollection[],
  router: MutationRouter
): TableAction<ListCollection>[] {
  const inputOf = (selection: BulkSelection) => ({
    projectId,
    selection,
    title:
      selection.all || selection.ids.length !== 1
        ? undefined
        : rows.find((row) => row.id === selection.ids[0])?.title,
    router,
  });

  return [
    {
      id: "duplicate",
      label: "Duplicate",
      icon: CopyIcon,
      offered: () => true,
      run: (selection) => duplicateRows("collection", inputOf(selection)),
    },
    {
      id: "archive",
      label: "Archive",
      icon: ArchiveIcon,
      offered: (row) => row.archivedAt === null,
      run: (selection) => archiveCollections(inputOf(selection)),
    },
    {
      id: "unarchive",
      label: "Unarchive",
      icon: ArchiveOff,
      offered: (row) => row.archivedAt !== null,
      run: (selection) => unarchiveCollections(inputOf(selection)),
    },
  ];
}

export const collectionTable = {
  kind: "collection",
  identityField: "title",
  href: collectionHref,
  toPeekRow: collectionToPeekRow,
  searchedFields: (row) => [
    { column: "title", label: "title", text: row.title },
    { column: "upc", label: "UPC", text: row.upc },
  ],
  pageQuery: pageQueryOf,
  board: {
    fetchPage: async (
      projectId,
      { page, pageSize, status, filters },
      scope
    ) => {
      const result = await collectionApi.page(browserApi, projectId, {
        ...pageQueryOf(filters, scope),
        page,
        pageSize,
        status,
      });
      if (isActionError(result)) return result;
      return { rows: result.rows, rowCount: result.rowCount };
    },
    toCard: (row) => ({
      id: row.id,
      title: row.title,
      subtitle: pluralizeCount(row.tracks?.length ?? 0, "track"),
      savedAt: row.lastSaveAt,
      image: row.image,
      priority: row.priority,
      archived: row.archivedAt !== null,
    }),
  },
  useParts: ({
    projectId,
    projectLabels,
    statuses,
    priorityLevels,
    customFields,
    rows,
    embedded,
  }) => {
    const mutate = useMutate();
    const router = useRouter();
    const actions = useMemo(
      () => collectionTableActions(projectId, rows, router),
      [projectId, rows, router]
    );
    const columns = useMemo(
      () => collectionColumns(projectId, projectLabels, customFields),
      [projectId, projectLabels, customFields]
    );

    const editableCells: Record<string, EditableCellConfig> = useMemo(
      () => ({
        priority: { type: "priority", priorityLevels },
        status: { type: "status", statuses },
        releaseDate: { type: "date" },
        upc: { type: "text", placeholder: "UPC" },
        ...customFieldCells(customFields),
      }),
      [statuses, priorityLevels, customFields]
    );

    const filterColumns: FilterColumnConfig[] = useMemo(
      () => [
        {
          id: "status",
          label: "Status",
          param: "status",
          options: statuses.map((s) => ({
            value: String(s.id),
            label: s.name,
          })),
        },
        priorityFilterColumn(priorityLevels),
        ...customFieldFilterColumns(customFields),
      ],
      [statuses, priorityLevels, customFields]
    );

    const cards = useMemo(
      () => ({
        keyFields: COLLECTION_CARD_FIELDS,
        play: (row: ListCollection) => ({
          kind: "collection" as const,
          id: row.id,
          title: row.title,
          noAudio: !row.hasPlayableAudio,
        }),
        childCard: (track: EntityTableChild["collection"]) => ({
          id: track.id,
          title: track.title,
          href: collectionTrackHref(track, projectId),
          status: track.status,
          play: {
            kind: "track" as const,
            id: track.id,
            title: track.title,
            noAudio: !track.hasPlayableAudio,
          },
        }),
        childNoun: "track",
      }),
      [projectId]
    );

    const initiallyHiddenColumns = useMemo(
      () => [
        "id",
        "priority",
        "upc",
        "updatedAt",
        "createdAt",
        // Beside a page's other sections there is room for what tells the
        // collections apart: the cover, title, status, tracks and last save.
        ...(embedded
          ? ["finishedTrackCount", "lastActivityAt", "releaseDate", "labels"]
          : []),
        ...customFieldKeys(customFields),
      ],
      [customFields, embedded]
    );

    const defaultStatusId = useSetting("project-defaults.collectionStatusId");

    const newRow: NewRowConfig = useMemo(
      () => ({
        entityLabel: "collection",
        defaults: { status: defaultStatusRaw(defaultStatusId, statuses) },
        fields: draftFieldsFrom(
          editableCells,
          [
            "title",
            "status",
            "priority",
            "releaseDate",
            ...customFieldKeys(customFields),
          ],
          // The identity column is a link, not an editable cell, so its draft
          // input is declared here.
          {
            title: {
              type: "text",
              placeholder: "Collection title",
              required: true,
            },
          }
        ),
        groupSeed: (groupParam, groupKey) => {
          const seed = customFieldSeed(customFields, groupParam, groupKey);
          if (seed) return seed;
          if (groupParam === "status")
            return { field: "status", value: Number(groupKey) };
          if (groupParam === "priority")
            return { field: "priority", value: Number(groupKey) };
          return null;
        },
        onCreate: async (draft) => {
          // With none, the server fills the collection's status.
          const statusId =
            draft.status == null ? undefined : Number(draft.status);
          const priorityId =
            draft.priority == null ? undefined : Number(draft.priority);
          const releaseDate =
            typeof draft.releaseDate === "string" ? draft.releaseDate : null;

          const result = await mutate(
            createEntity("collection", {
              title: String(draft.title),
              projectId,
              statusId,
              priorityId,
              releaseDate,
              fields: customFieldWrites(draft),
            })
          );
          if (isActionError(result)) {
            toast.error(`Failed to create collection: ${result.error}`);
            return false;
          }
          // The list rows carry a joined status the create response lacks, so
          // the default `createEntity` refresh refetches rather than splicing
          // in a partial row.
          toast.success(`Created "${String(draft.title)}"`);
          return true;
        },
      }),
      [
        editableCells,
        projectId,
        mutate,
        customFields,
        statuses,
        defaultStatusId,
      ]
    );

    const groupByOptions = useMemo(
      () => [
        { id: "status", label: "Status", filterParam: "status" },
        { id: "priority", label: "Priority", filterParam: "priority" },
        ...customFieldGroupings(customFields),
      ],
      [customFields]
    );

    const getRowGroupKey = useCallback(
      (row: ListCollection, groupKey: string) =>
        isCustomFieldKey(groupKey)
          ? customFieldGroupKey(row, groupKey)
          : groupKey === "priority"
            ? String(row.priority.id)
            : row.status?.id != null
              ? String(row.status.id)
              : null,
      []
    );

    const trackTitleConfig = useMemo(
      () => ({
        href: (track: EntityTableChild["collection"]) =>
          collectionTrackHref(track, projectId),
        image: (track: EntityTableChild["collection"]) =>
          imageUrl(track.image, TABLE_THUMB_WIDTH),
      }),
      [projectId]
    );

    const hoverPlay = useSetting("tables.hoverPlay");
    const subRows: SubRowsConfig<
      ListCollection,
      EntityTableChild["collection"]
    > = useMemo(
      () => ({
        getRows: (row) => row.tracks,
        cells: {
          play: (track, collection) => (
            <PlayAffordance
              kind="track"
              id={track.id}
              title={track.title}
              collectionId={collection.id}
              noAudio={!track.hasPlayableAudio}
              className={hoverPlay === "always" ? rowPlayAlways : rowPlay}
            />
          ),
          title: (track) => (
            <TitleCell row={track} config={trackTitleConfig}>
              {track.title}
            </TitleCell>
          ),
          priority: (track) => (
            <PriorityBadge level={track.priority} hideDefault />
          ),
        },
      }),
      [trackTitleConfig, hoverPlay]
    );

    return {
      columns,
      editableCells,
      filterColumns,
      newRow,
      groupByOptions,
      getRowGroupKey,
      subRows,
      cards,
      initiallyHiddenColumns,
      actions,
    };
  },
} satisfies EntityTableDefinition<"collection">;
