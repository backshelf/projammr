"use client";

import { dawNameOf } from "@/lib/daw";
import { updateTrackNumber } from "@/actions/tracks";
import type { BulkSelection } from "@/entities/api";
import type { NewRowConfig } from "@/components/tables/DraftRow";
import type {
  CellValue,
  EditableCellConfig,
  FilterColumnConfig,
  TableAction,
} from "@/components/tables/generic-table-types";
import type { SubRowsConfig } from "@/components/tables/generic-table-types";
import {
  customFieldCells,
  customFieldFilterColumns,
  customFieldGroupings,
  customFieldGroupKey,
  customFieldKeys,
  customFieldSeed,
} from "@/components/tables/custom-field-parts";
import { customFieldWrites, isCustomFieldKey } from "@/fields/custom-field";
import { LabelsCell } from "@/components/tables/LabelsCell";
import { draftFieldsFrom } from "@/components/tables/new-row";
import {
  lastSaveField,
  releaseDateField,
} from "@/components/tables/peek-fields";
import type { PeekField, PeekRow } from "@/components/tables/PeekPanel";
import { priorityFilterColumn } from "@/components/tables/Priority";
import {
  statusFilterColumn,
  unfinishedShortcuts,
} from "@/components/tables/status-filter";
import { archiveTracks, unarchiveTracks } from "@/entities/track/archive";
import { duplicateRows } from "@/entities/duplicate";
import { pageQueryOf, trackApi } from "@/entities/track/api";
import { sessionHref } from "@/entities/session/columns";
import {
  moveTrackInCollection,
  removeTracksFromCollection,
} from "@/entities/collection/membership";
import { DELETE_CONFIRM } from "@/entities/deletion-copy";
import {
  createEntity,
  linkTracksToCollection,
  removeTrackRelation,
} from "@/entities/mutations";
import type {
  EntityTableChild,
  EntityTableDefinition,
} from "@/entities/table-types";
import { defaultStatusRaw } from "@/components/forms/components/default-status";
import { useMutate } from "@/hooks/use-mutate";
import { toastActionResult } from "@/lib/action-toast";
import { withoutArchived } from "@/lib/archived";
import { MISSING_FILTERS, withFilters } from "@/lib/table-params";
import { useFeedbackPolicy } from "@/lib/policies/provider";
import { useSetting } from "@/lib/settings/provider";
import { browserApi } from "@/lib/browser-api";
import { clientGetTrackSessions } from "@/lib/client-api";
import type { MutationRouter } from "@/lib/mutation";
import { hrefFromParsedRoute } from "@/lib/utils";
import {
  Archive as ArchiveIcon,
  ArchiveOff,
  Copy as CopyIcon,
  LinkOff,
} from "@backshelf/icons";
import type { ListTrack } from "@workspace/api/api";
import { isActionError } from "@workspace/api/lib/action-result";
import { pluralizeCount } from "@workspace/session-diff/format";
import { keyParts } from "@workspace/session-diff/musical-key";
import { Formatted, useFormat } from "@workspace/ui/components/format-provider";
import { useRouter } from "next/navigation";
import { useCallback, useMemo, useState } from "react";
import { toast } from "sonner";

import {
  type SessionRow,
  SessionTitle,
  TrackBpm,
  trackColumns,
  trackCoverImage,
  trackHref,
  TrackKey,
} from "./columns";

/** The DAW of a set under a track, once the whole row has loaded. */
const setDaw = ({ daw, dawName = null }: SessionRow): string | undefined =>
  daw && dawNameOf({ daw, dawName });

/** The ids `trackToPeekRow` gives its fields — what a card's `keyFields` may name. */
type TrackPeekFieldId =
  | "lastSave"
  | "bpm"
  | "key"
  | "duration"
  | "version"
  | "openComments"
  | "collections"
  | "releaseDate"
  | "isrc"
  | "iswc"
  | "id";

/** A track's row data projected onto the peek panel's shape — shared by the
 *  table and the board view, which both open the same panel from a row. */
function trackToPeekRow(row: ListTrack): PeekRow {
  const artists = Array.isArray(row.artists) ? row.artists : [];
  const fields: (PeekField & { id: TrackPeekFieldId })[] = [
    lastSaveField(row.lastSaveAt),
    {
      id: "bpm",
      label: "BPM",
      value: (row.bpm ?? row.detectedBpm) != null && <TrackBpm row={row} />,
      cardValue: <TrackBpm row={row} unit />,
    },
    {
      id: "key",
      label: "Key",
      value: (row.key ?? row.detectedKey) != null && <TrackKey row={row} />,
    },
    {
      id: "duration",
      label: "Duration",
      value: row.durationMs != null && (
        <Formatted>{(format) => format.duration(row.durationMs!)}</Formatted>
      ),
    },
    {
      id: "version",
      label: "Version",
      value: row.primaryVersion != null && `v${row.primaryVersion}`,
    },
    {
      id: "openComments",
      label: "Open comments",
      value: row.openComments || null,
      cardValue: pluralizeCount(row.openComments, "open comment"),
    },
    {
      id: "collections",
      label: "Collections",
      value: (row.collections ?? []).map((c) => c.title).join(", "),
      span: 3,
    },
    releaseDateField(row.releaseDate),
    {
      id: "isrc",
      label: "ISRC",
      value: row.isrc,
      mono: true,
      span: 2,
      edit: {
        field: "isrc",
        type: "text",
        value: row.isrc,
        placeholder: "e.g. US-ABC-12-34567",
      },
    },
    {
      id: "iswc",
      label: "ISWC",
      value: row.iswc,
      mono: true,
      span: 2,
      edit: {
        field: "iswc",
        type: "text",
        value: row.iswc,
        placeholder: "e.g. T-12345678900",
      },
    },
    { id: "id", label: "ID", value: row.id, mono: true },
  ];
  return {
    id: row.id,
    trackNumber: row.trackNumber,
    title: row.title,
    subtitle: artists.join(", "),
    flag: row.explicit ? "Explicit" : undefined,
    image: trackCoverImage(row),
    priority: row.priority,
    status: row.status,
    fields,
    related: [
      {
        label: "Sets",
        items: (row.sessions ?? []).map((session) => ({
          id: session.id,
          label: session.name,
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

/** Where a track lives and its tempo: the two things a phone list can carry
 *  beside the artists. */
const TRACK_CARD_FIELDS: TrackPeekFieldId[] = ["collections", "bpm"];

/** The same card on a collection's own page, whose name it would only repeat:
 *  how long the track runs, which version it plays, and what is unresolved. */
export const COLLECTION_TRACK_CARD_FIELDS: TrackPeekFieldId[] = [
  "duration",
  "version",
  "openComments",
];

/**
 * Duplicate, Archive on a live track, Unarchive on an archived one, and in a collection's
 * own table a way out of the collection that keeps the track. A run of exactly
 * one id names that track (from `rows`) in its toast.
 */
export function trackTableActions(
  projectId: number,
  rows: ListTrack[],
  router: MutationRouter,
  collectionId?: number
): TableAction<ListTrack>[] {
  const titleOf = (selection: BulkSelection) =>
    selection.all || selection.ids.length !== 1
      ? undefined
      : rows.find((row) => row.id === selection.ids[0])?.title;

  const inCollection: TableAction<ListTrack>[] =
    collectionId === undefined
      ? []
      : [
          {
            id: "remove-from-collection",
            label: "Remove from collection",
            icon: LinkOff,
            offered: () => true,
            run: async (selection) =>
              selection.all
                ? { ok: false, message: "Pick the tracks to remove" }
                : removeTracksFromCollection({
                    collectionId,
                    trackIds: selection.ids,
                    title: titleOf(selection),
                    router,
                  }),
          },
        ];

  return [
    ...inCollection,
    {
      id: "duplicate",
      label: "Duplicate",
      icon: CopyIcon,
      offered: () => true,
      run: (selection) =>
        duplicateRows("track", {
          projectId,
          selection,
          title: titleOf(selection),
          router,
          collectionId,
        }),
    },
    {
      id: "archive",
      label: "Archive",
      icon: ArchiveIcon,
      offered: (row) => row.archivedAt == null,
      run: (selection) =>
        archiveTracks({
          projectId,
          selection,
          title: titleOf(selection),
          router,
        }),
    },
    {
      id: "unarchive",
      label: "Unarchive",
      icon: ArchiveOff,
      offered: (row) => row.archivedAt != null,
      run: (selection) =>
        unarchiveTracks({
          projectId,
          selection,
          title: titleOf(selection),
          router,
        }),
    },
  ];
}

/**
 * The confirm in a collection's own table, where Delete sits a row below
 * "Remove from collection" and does far more.
 */
const deleteCopyInCollection = (count: number) => ({
  ...DELETE_CONFIRM.track(count),
  description: `This takes ${count === 1 ? "the track" : "the tracks"} out of the whole project, not just this collection. ${DELETE_CONFIRM.track(count).description}`,
});

export const trackTable = {
  kind: "track",
  identityField: "title",
  href: (row, projectId, scope) =>
    trackHref(row, projectId, scope?.collectionId),
  toPeekRow: trackToPeekRow,
  searchedFields: (row) => [
    { column: "title", label: "title", text: row.title },
    { column: "artists", label: "artists", text: row.artists?.join(", ") },
    { column: "isrc", label: "ISRC", text: row.isrc },
    { column: "iswc", label: "ISWC", text: row.iswc },
  ],
  pageQuery: pageQueryOf,
  board: {
    fetchPage: async (
      projectId,
      { page, pageSize, status, filters },
      scope
    ) => {
      const result = await trackApi.page(browserApi, projectId, {
        ...pageQueryOf(filters, scope),
        page,
        pageSize,
        status,
      });
      if (isActionError(result)) return result;
      return { rows: result.rows, rowCount: result.rowCount };
    },
    toCard: (row, { ownArtists }) => ({
      id: row.id,
      title: row.title,
      subtitle: [
        (row.collections ?? []).map((c) => c.title).join(", "),
        (row.artists ?? [])
          .filter((artist) => !ownArtists.includes(artist))
          .join(", "),
      ]
        .filter(Boolean)
        .join(" · "),
      savedAt: row.lastSaveAt,
      image: trackCoverImage(row),
      priority: row.priority,
      archived: row.archivedAt !== null,
    }),
  },
  useParts: ({
    projectId,
    embedded,
    canEdit,
    statuses,
    projectLabels,
    priorityLevels,
    relationTypes,
    customFields,
    facets,
    rows: tracks,
    scope: { collectionId, collections },
  }) => {
    const liveCollections = useMemo(
      () => withoutArchived(collections),
      [collections]
    );
    const mutate = useMutate();
    const router = useRouter();
    const { undoWindowMs } = useFeedbackPolicy();
    const format = useFormat();

    const actions = useMemo(
      () => trackTableActions(projectId, tracks, router, collectionId),
      [projectId, tracks, router, collectionId]
    );

    const removeFromCollection = useCallback(
      async (targetCollectionId: number, trackId: number) =>
        toastActionResult(
          await removeTracksFromCollection({
            collectionId: targetCollectionId,
            trackIds: [trackId],
            title: tracks.find((track) => track.id === trackId)?.title,
            router,
          }),
          undoWindowMs
        ),
      [tracks, router, undoWindowMs]
    );

    const removeRelation = useCallback(
      async (trackId: number, relationId: number) => {
        const result = await mutate(removeTrackRelation(trackId, relationId));
        if (isActionError(result)) {
          toast.error(`Failed to remove relation: ${result.error}`);
          return;
        }
        toast.success("Relation removed");
      },
      [mutate]
    );

    const columns = useMemo(
      () =>
        trackColumns(
          projectId,
          projectLabels,
          collectionId,
          removeFromCollection,
          removeRelation,
          customFields
        ),
      [
        projectId,
        projectLabels,
        collectionId,
        removeFromCollection,
        removeRelation,
        customFields,
      ]
    );

    const editableCells: Record<string, EditableCellConfig> = useMemo(
      () => ({
        artists: { type: "list", placeholder: "Comma-separated names" },
        priority: { type: "priority", priorityLevels },
        status: { type: "status", statuses },
        releaseDate: { type: "date" },
        isrc: { type: "text", placeholder: "USXX12300000" },
        iswc: { type: "text", placeholder: "T-00000000000" },
        explicit: { type: "checkbox" },
        ...(collectionId != null
          ? { trackNumber: { type: "number" as const, placeholder: "#" } }
          : {}),
        ...customFieldCells(customFields),
      }),
      [statuses, priorityLevels, collectionId, customFields]
    );

    const filterColumns: FilterColumnConfig[] = useMemo(
      () => [
        {
          ...statusFilterColumn(statuses),
          shortcuts: unfinishedShortcuts(statuses),
        },
        priorityFilterColumn(priorityLevels),
        {
          id: "collections",
          label: "Collection",
          param: "collection",
          options: collections.map((c) => ({
            value: String(c.id),
            label: c.title,
            retired: c.archivedAt !== null,
          })),
        },
        {
          id: "relations",
          label: "Relation",
          param: "relation",
          options: [
            { value: "any", label: "Has any relation" },
            ...relationTypes.map((t) => ({
              value: String(t.id),
              label: t.name,
            })),
          ],
        },
        {
          id: "labels",
          label: "Label",
          param: "label",
          options: projectLabels.map((l) => ({
            value: String(l.id),
            label: l.name,
          })),
        },
        {
          id: "artists",
          label: "Artist",
          param: "artist",
          options: Object.keys(facets?.artist ?? {})
            .sort((a, b) => a.localeCompare(b))
            .map((name) => ({ value: name, label: name })),
        },
        {
          id: "explicit",
          label: "Explicit",
          param: "explicit",
          options: [
            { value: "true", label: "Explicit" },
            { value: "false", label: "Not explicit" },
          ],
        },
        {
          id: "key",
          label: "Key",
          param: "key",
          options: Object.keys(facets?.key ?? {})
            .map((key) => {
              const { tonic, scale } = keyParts(key);
              return { value: key, label: format.key(tonic, scale) ?? key };
            })
            .sort((a, b) => a.label.localeCompare(b.label)),
        },
        {
          id: "bpm",
          label: "BPM",
          param: "bpm",
          control: "range",
          input: "number",
        },
        {
          id: "lufs",
          label: "LUFS",
          param: "lufs",
          control: "range",
          input: "number",
        },
        {
          id: "releaseDate",
          label: "Release date",
          param: "releaseDate",
          control: "range",
          input: "date",
        },
        {
          id: "hasAudio",
          label: "Audio",
          param: "hasAudio",
          options: [
            { value: "true", label: "Has audio" },
            { value: "false", label: "No audio" },
          ],
        },
        {
          id: "openComments",
          label: "Open comments",
          param: "openComments",
          options: [
            { value: "true", label: "Has open comments" },
            { value: "false", label: "No open comments" },
          ],
        },
        {
          id: "missing",
          label: "Missing",
          param: "missing",
          multiple: true,
          listed: true,
          counted: false,
          options: Object.entries(MISSING_FILTERS).map(([param, flag]) => ({
            value: param,
            label: flag.label,
          })),
          flags: Object.fromEntries(
            Object.entries(MISSING_FILTERS).map(([param, flag]) => [
              param,
              flag.value,
            ])
          ),
        },
        ...customFieldFilterColumns(customFields),
      ],
      [
        statuses,
        priorityLevels,
        relationTypes,
        collections,
        projectLabels,
        facets,
        customFields,
        format,
      ]
    );

    const defaultStatusId = useSetting("project-defaults.trackStatusId");
    const defaultArtists = useSetting("project-defaults.artists");

    const newRow: NewRowConfig = useMemo(
      () => ({
        entityLabel: "track",
        defaults: {
          status: defaultStatusRaw(defaultStatusId, statuses),
          artists: defaultArtists.join(", "),
        },
        fields: draftFieldsFrom(
          editableCells,
          [
            "title",
            "artists",
            "status",
            "priority",
            ...customFieldKeys(customFields),
          ],
          {
            // The identity column is a link, not an editable cell, so its
            // draft input is declared here.
            title: {
              type: "text",
              placeholder: "Track title",
              required: true,
            },
            // Never a visible column, so only ever rendered (locked) when a
            // collection group header opens its "+ Add" row.
            collection: { type: "number" },
          }
        ),
        groupSeed: (groupParam, groupKey) => {
          const seed = customFieldSeed(customFields, groupParam, groupKey);
          if (seed) return seed;
          if (groupParam === "status")
            return { field: "status", value: Number(groupKey) };
          if (groupParam === "priority")
            return { field: "priority", value: Number(groupKey) };
          if (groupParam === "collection")
            return { field: "collection", value: Number(groupKey) };
          return null;
        },
        onCreate: async (draft) => {
          const artists = Array.isArray(draft.artists) ? draft.artists : [];
          const statusId =
            draft.status == null ? undefined : Number(draft.status);
          // A level id; with none, the server gives the track the default.
          const priorityId =
            draft.priority == null ? undefined : Number(draft.priority);
          const targetCollectionId =
            collectionId ??
            (draft.collection == null ? undefined : Number(draft.collection));

          const result = await mutate(
            createEntity(
              "track",
              {
                title: String(draft.title),
                artists,
                statusId,
                priorityId,
                projectId,
                fields: customFieldWrites(draft),
              },
              // A link follows when there's a target collection, and its own
              // "route" invalidation does the one refresh; with no link,
              // createEntity's default ["route"] refreshes here instead.
              targetCollectionId ? [] : ["route"]
            )
          );
          if (isActionError(result)) {
            toast.error(`Failed to create track: ${result.error}`);
            return false;
          }

          if (targetCollectionId) {
            // The list rows carry joined status, collections and sessions the
            // create response lacks, so let the link's own "route" refresh do
            // the one refetch rather than splice a partial row.
            const addResult = await mutate(
              linkTracksToCollection(targetCollectionId, [result.id])
            );
            if (isActionError(addResult)) {
              toast.error(
                `Failed to add track to collection: ${addResult.error}`
              );
              return false;
            }
          }

          toast.success(`Created "${String(draft.title)}"`);
          return true;
        },
      }),
      [
        editableCells,
        projectId,
        collectionId,
        mutate,
        customFields,
        statuses,
        defaultStatusId,
        defaultArtists,
      ]
    );

    const groupByOptions = useMemo(
      () => [
        { id: "status", label: "Status", filterParam: "status" },
        { id: "priority", label: "Priority", filterParam: "priority" },
        // One collection's own list is all in that group.
        ...(collectionId == null
          ? [
              {
                id: "collection",
                label: "Collection",
                filterParam: "collection",
              },
            ]
          : []),
        { id: "label", label: "Label", filterParam: "label" },
        { id: "artist", label: "Artist", filterParam: "artist" },
        ...customFieldGroupings(customFields),
      ],
      [customFields, collectionId]
    );

    const getRowGroupKey = useCallback(
      (row: ListTrack, groupKey: string): string | string[] | null => {
        if (isCustomFieldKey(groupKey))
          return customFieldGroupKey(row, groupKey);
        if (groupKey === "priority") return String(row.priority.id);
        if (groupKey === "collection")
          return row.collections.map((c) => String(c.id));
        if (groupKey === "label")
          return (row.labels ?? []).map((l) => String(l.id));
        if (groupKey === "artist")
          return Array.isArray(row.artists) ? row.artists : [];
        return row.status?.id != null ? String(row.status.id) : null;
      },
      []
    );

    const mutationOptions = useMemo(
      () => ({
        // The number lives on the collection-track membership, so it is saved
        // through the collection rather than as a field on the track. Other
        // fields fall through to the default patch.
        saveField: async (
          rowId: number,
          field: string,
          value: CellValue
        ): Promise<boolean | undefined> => {
          if (field !== "trackNumber") return undefined;
          if (collectionId == null) return false;
          const next = Number(value);
          if (!Number.isFinite(next)) {
            toast.error("Track number must be a number");
            return false;
          }
          const result = await updateTrackNumber(collectionId, rowId, next);
          if (isActionError(result)) {
            toast.error(`Save failed: ${result.error}`);
            return false;
          }
          return true;
        },
      }),
      [collectionId]
    );

    const onBulkAddToCollection = useCallback(
      async (targetCollectionId: number, trackIds: number[]) => {
        const result = await mutate(
          linkTracksToCollection(targetCollectionId, trackIds)
        );
        return isActionError(result)
          ? { ok: false }
          : { ok: true, count: result.added };
      },
      [mutate]
    );

    const onBulkNewCollection = useCallback(
      async (title: string, trackIds: number[]) => {
        // The link that follows does the refresh.
        const created = await mutate(
          createEntity("collection", { title, projectId }, [])
        );
        if (isActionError(created)) {
          toast.error(`Failed to create collection: ${created.error}`);
          return { ok: false };
        }
        const open = () =>
          router.push(`/project/${projectId}/collection/${created.id}`);
        const linked = await mutate(
          linkTracksToCollection(created.id, trackIds)
        );
        if (isActionError(linked)) {
          toast.error(
            `Made "${title}", but could not add the tracks: ${linked.error}`,
            { action: { label: "Open", onClick: open } }
          );
          router.refresh();
          // Trying again would make a second one.
          return { ok: true };
        }
        return { ok: true, open };
      },
      [mutate, projectId, router]
    );

    // Full session rows per track, once the track has been expanded. Until the
    // fetch lands, the summaries the listing carries stand in. Keyed off the
    // `tracks` identity: a refetched page starts the caches over, so an
    // expanded track's children never go stale against a fresh parent.
    const [loadedSessions, setLoadedSessions] = useState<{
      forTracks: ListTrack[];
      byTrack: Record<number, SessionRow[]>;
    }>({ forTracks: tracks, byTrack: {} });
    const sessionsByTrack = useMemo(
      () => (loadedSessions.forTracks === tracks ? loadedSessions.byTrack : {}),
      [loadedSessions, tracks]
    );

    const handleRowExpand = useCallback(
      async (row: ListTrack) => {
        const result = await clientGetTrackSessions(row.id);
        if (isActionError(result)) {
          toast.error(`Failed to load sessions: ${result.error}`);
          return;
        }
        setLoadedSessions((prev) => ({
          forTracks: tracks,
          byTrack: {
            ...(prev.forTracks === tracks ? prev.byTrack : {}),
            [row.id]: result,
          },
        }));
      },
      [tracks]
    );

    const subRows: SubRowsConfig<ListTrack, EntityTableChild["track"]> =
      useMemo(
        () => ({
          getRows: (row) => sessionsByTrack[row.id] ?? row.sessions,
          onExpand: handleRowExpand,
          cells: {
            title: (session) => (
              <SessionTitle
                session={session}
                projectId={projectId}
                collectionId={collectionId}
              />
            ),
            artists: (session) => setDaw(session),
            key: (session) => (
              <Formatted>
                {(format) => format.key(session.rootNote, session.scale)}
              </Formatted>
            ),
            bpm: (session) =>
              session.tempo && (
                <Formatted>
                  {(format) => format.tempo(session.tempo!)}
                </Formatted>
              ),
            labels: (session) => (
              <LabelsCell
                entityType="session"
                entityId={session.id}
                projectLabels={projectLabels}
              />
            ),
          },
        }),
        [
          sessionsByTrack,
          handleRowExpand,
          projectLabels,
          projectId,
          collectionId,
        ]
      );

    const cards = useMemo(
      () => ({
        keyFields:
          collectionId === undefined
            ? TRACK_CARD_FIELDS
            : COLLECTION_TRACK_CARD_FIELDS,
        play: (row: ListTrack) => ({
          kind: "track" as const,
          id: row.id,
          title: row.title,
          noAudio: !row.hasPlayableAudio,
        }),
        childCard: (session: SessionRow) => ({
          id: session.id,
          title: session.name,
          subtitle: [
            setDaw(session),
            session.tempo && format.tempo(session.tempo, { unit: true }),
          ]
            .filter(Boolean)
            .join(" · "),
          href: sessionHref(session, projectId, collectionId),
        }),
        childNoun: "set",
      }),
      [projectId, collectionId, format]
    );

    const rowAccent = useMemo(
      () => ({ accentHex: (row: ListTrack) => row.status?.colourHex }),
      []
    );

    const numberless =
      !canEdit &&
      tracks.length > 0 &&
      tracks.every((track) => track.trackNumber == null);
    const initiallyHiddenColumns = useMemo(
      () => [
        "id",
        "releaseDate",
        "isrc",
        "iswc",
        "explicit",
        "relations",
        "lastSaveAt",
        "openComments",
        "saveCount",
        "updatedAt",
        "createdAt",
        ...(embedded ? ["collections"] : []),
        // Only a collection gives a track a number, and one that numbers none
        // of its tracks would show a column of blanks, but for the drag handle
        // an editor gets there. Its page 1 is in track order with the
        // unnumbered last, so that page answers for them all.
        ...(collectionId == null || numberless ? ["trackNumber"] : []),
        ...customFieldKeys(customFields),
      ],
      [embedded, collectionId, numberless, customFields]
    );

    const defaultSort = useMemo(
      () =>
        collectionId == null ? undefined : { id: "trackNumber", desc: false },
      [collectionId]
    );

    const wholeList = useMemo(
      () =>
        collectionId == null
          ? undefined
          : {
              label: "Filter or group in All tracks",
              href: withFilters(
                hrefFromParsedRoute({ kind: "track-all" }, projectId),
                { collection: collectionId }
              ),
            },
      [collectionId, projectId]
    );

    const reorder = useMemo(
      () =>
        collectionId == null
          ? undefined
          : {
              columnId: "trackNumber",
              onMove: async (trackId: number, overTrackId: number) => {
                const result = await mutate(
                  moveTrackInCollection(collectionId, trackId, overTrackId)
                );
                if (isActionError(result)) {
                  toast.error(`Reorder failed: ${result.error}`);
                  return false;
                }
                return true;
              },
              onSetPlace: async (trackId: number, trackNumber: number) => {
                const result = await updateTrackNumber(
                  collectionId,
                  trackId,
                  trackNumber
                );
                if (isActionError(result)) {
                  toast.error(`Reorder failed: ${result.error}`);
                  return false;
                }
                return true;
              },
            },
      [collectionId, mutate]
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
      rowAccent,
      reorder,
      wholeList,
      deleteCopy: collectionId == null ? undefined : deleteCopyInCollection,
      initiallyHiddenColumns,
      defaultSort,
      bulkCollections: liveCollections,
      onBulkAddToCollection,
      onBulkNewCollection,
      mutationOptions,
      actions,
    };
  },
} satisfies EntityTableDefinition<"track">;
