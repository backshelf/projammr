"use client";

import {
  BOARD_PAGE_SIZE,
  BoardView,
} from "@/components/tables/board/BoardView";
import { TrackPlayList } from "@/components/music-player/PlayList";
import type { BoardHandle } from "@/components/tables/board/board-types";
import { boardSortColumns } from "@/components/tables/board/board-sort";
import { BoardSortMenu } from "@/components/tables/board/BoardSortMenu";
import { useBoardCards } from "@/components/tables/board/use-board-cards";
import type { EmptyColumns } from "@/components/tables/cards/FilterSheet";
import { FilterSheetButton } from "@/components/tables/cards/FilterSheetButton";
import {
  assembleEntityTableProps,
  EMPTY_LIST,
  RECENT_FIRST,
} from "@/components/tables/entity-table-props";
import type { CellValue } from "@/components/tables/generic-table-types";
import { validateDraft } from "@/components/tables/new-row";
import {
  FilterMenu,
  filterPatch,
  filterValue,
} from "@/components/tables/filter-controls";
import { SavedViewsMenu } from "@/components/tables/toolbar-menus";
import { useSavedViews } from "@/components/tables/use-saved-views";
import { useTableUrlState } from "@/components/tables/use-table-url-state";
import { entityModule } from "@/entities";
import type {
  EntityTableContext,
  EntityTableRow,
  EntityTableScope,
} from "@/entities/table-types";
import { entityTable } from "@/entities/tables";
import { pageQueryOf } from "@/entities/track/api";
import { useEntityMutations } from "@/hooks/use-entity-mutations";
import { useProjectRole } from "@/hooks/use-project-role";
import { useShallowStable } from "@/hooks/use-shallow-stable";
import { useSetting } from "@/lib/settings/provider";
import {
  TABLE_PARAM,
  isFilterParam,
  type TableSearchParams,
} from "@/lib/table-params";
import { useHydrated } from "@workspace/ui/hooks/use-hydrated";
import { toast } from "sonner";
import { Restore, Search as SearchIcon } from "@backshelf/icons";
import type {
  CustomField,
  Label,
  PriorityScaleLevel,
  RelationTypeEntry,
  SavedView,
  Status,
  TableEntityKind,
} from "@workspace/api/api";
import { Button } from "@workspace/ui/components/button";
import { Input } from "@workspace/ui/components/input";
import { useCallback, useMemo, useRef } from "react";

const EMPTY_FILTERS: TableSearchParams = {};

export type EntityBoardProps<K extends TableEntityKind> = {
  kind: K;
  projectId: number;
  statuses: Status[];
  filters?: TableSearchParams;
  scope?: EntityTableScope[K];
  projectLabels?: Label[];
  priorityLevels?: PriorityScaleLevel[];
  relationTypes?: RelationTypeEntry[];
  customFields?: CustomField[];
  savedViews?: SavedView[];
  me?: string;
};

/**
 * Any entity kind's board. The kind's definition supplies the column fetch and
 * the card projection through its `board`; the href, the peek panel, the
 * status move, and the shared search/filter/saved-views toolbar come from the
 * kind just as they do for its table.
 */
export function EntityBoard<K extends TableEntityKind>({
  kind,
  projectId,
  statuses,
  filters = EMPTY_FILTERS,
  scope,
  projectLabels,
  priorityLevels,
  relationTypes,
  customFields,
  savedViews,
  me,
}: EntityBoardProps<K>) {
  const definition = entityTable(kind);
  const board = definition.board;
  if (!board) throw new Error(`The ${kind} kind has no board`);

  const canEdit = useProjectRole()?.can("editor") ?? true;
  const urlState = useTableUrlState({ navigate: true });

  const tableCtx: EntityTableContext<K> = useMemo(
    () => ({
      projectId,
      embedded: false,
      canEdit,
      statuses,
      projectLabels: projectLabels ?? EMPTY_LIST,
      priorityLevels: priorityLevels ?? EMPTY_LIST,
      relationTypes: relationTypes ?? EMPTY_LIST,
      customFields: customFields ?? EMPTY_LIST,
      scope: scope as EntityTableScope[K],
      facets: undefined,
      rows: EMPTY_LIST as EntityTableRow[K][],
    }),
    [
      projectId,
      canEdit,
      statuses,
      projectLabels,
      priorityLevels,
      relationTypes,
      customFields,
      scope,
    ]
  );

  const parts = useShallowStable(definition.useParts(tableCtx));
  const boardFilterColumns = useMemo(
    () =>
      (parts.filterColumns ?? []).filter((column) => column.param !== "status"),
    [parts.filterColumns]
  );

  const savedViewsConfig = useSavedViews(projectId, kind, savedViews, me ?? "");
  const mutations = useEntityMutations(kind, projectId, parts.mutationOptions);
  const boardRef = useRef<BoardHandle>(null);

  // What the kind's table would be handed: a card's menu, its panel and "+ Add"
  // are the list's, over the same handlers.
  const table = useMemo(
    () =>
      assembleEntityTableProps<K>({
        definition,
        entity: entityModule(kind),
        parts,
        mutations,
        savedViews: savedViewsConfig,
        props: {
          kind,
          rows: EMPTY_LIST as EntityTableRow[K][],
          projectId,
          statuses,
          projectLabels,
          priorityLevels,
          customFields,
          scope: scope as EntityTableScope[K],
        },
        rowsPerLoad: BOARD_PAGE_SIZE,
        pinnedIdentityColumn: false,
      }),
    [
      definition,
      kind,
      parts,
      mutations,
      savedViewsConfig,
      projectId,
      statuses,
      projectLabels,
      priorityLevels,
      customFields,
      scope,
    ]
  );
  const cards = useBoardCards<K>({ table, board: boardRef, canEdit });

  const { onCellSave } = mutations;
  const fields = useMemo(
    () => ({
      onSave: onCellSave,
      patch: (row: EntityTableRow[K], field: string, value: CellValue) =>
        field === "priorityId"
          ? {
              ...row,
              priority:
                priorityLevels?.find((level) => level.id === value) ??
                row.priority,
            }
          : { ...row, [field]: value },
      titleField: definition.identityField,
      kind,
      projectId,
      vocabularies: { statuses, priorityLevels, customFields },
    }),
    [
      onCellSave,
      priorityLevels,
      definition,
      kind,
      projectId,
      statuses,
      customFields,
    ]
  );

  const { newRow } = parts;
  const onAddCard = useCallback(
    async (statusId: number, title: string) => {
      if (!newRow) return false;
      const draft = validateDraft(
        newRow.fields,
        { ...newRow.defaults, [definition.identityField]: title },
        { status: statusId },
        ["status"]
      );
      if (!draft.ok) {
        toast.error(draft.errors[0]?.error ?? "Could not create it");
        return false;
      }
      return newRow.onCreate(draft.value);
    },
    [newRow, definition]
  );

  const ownArtists = useSetting("project-defaults.artists");
  const toCard = useCallback(
    (row: EntityTableRow[K]) => board.toCard(row, { ownArtists }),
    [board, ownArtists]
  );

  // The board has no header to sort by, so its toolbar lists the columns. Every
  // card in a column shares its status, so that one orders nothing.
  const sortColumns = useMemo(
    () =>
      parts.columns.flatMap((column) => {
        const { id, header, enableSorting } = column;
        // A column with nothing to read from the row, such as the play button,
        // has nothing to sort by either.
        const sortable =
          enableSorting !== false &&
          ("accessorFn" in column || "accessorKey" in column);
        return id && id !== "status" && sortable
          ? [{ id, columnDef: { header } }]
          : [];
      }),
    [parts.columns]
  );
  const hydrated = useHydrated();

  // Once hydrated, `urlState` is authoritative for table-owned filter keys
  // (`q`, `sort`, `group`, and every `isFilterParam` key) so clearing Search,
  // clearing a FilterMenu, or clicking Reset drops initial server `filters`
  // instead of keeping stale props stuck, while preserving route-scope params
  // such as `archived`.
  const effectiveFilters = useMemo<TableSearchParams>(() => {
    if (!hydrated) return filters;
    const preserved = Object.fromEntries(
      Object.entries(filters).filter(
        ([key]) =>
          key !== TABLE_PARAM.search &&
          key !== TABLE_PARAM.sort &&
          key !== TABLE_PARAM.grouping &&
          !isFilterParam(key)
      )
    ) as TableSearchParams;
    return {
      ...preserved,
      ...urlState.viewParams(),
    };
  }, [hydrated, filters, urlState]);

  const queryKey = useMemo(
    () => JSON.stringify({ projectId, filters: effectiveFilters, scope }),
    [projectId, effectiveFilters, scope]
  );

  const toPlay = useCallback(
    (row: EntityTableRow[K]) => {
      if (kind !== "track") return null;
      const track = row as {
        id: number;
        title?: string;
        hasPlayableAudio?: boolean;
      };
      return {
        kind: "track" as const,
        id: track.id,
        title: track.title,
        noAudio: track.hasPlayableAudio === false,
      };
    },
    [kind]
  );

  const fetchColumn = useCallback(
    (statusId: number, page: number) =>
      board.fetchPage(
        projectId,
        {
          page,
          pageSize: BOARD_PAGE_SIZE,
          status: statusId,
          filters: effectiveFilters,
        },
        scope
      ),
    [board, projectId, effectiveFilters, scope]
  );

  const href = useCallback(
    (row: EntityTableRow[K]) => definition.href(row, projectId, scope),
    [definition, projectId, scope]
  );

  const onMoveCard = useCallback(
    (rowId: number, newStatusId: number) =>
      onCellSave(rowId, "statusId", newStatusId),
    [onCellSave]
  );

  const hasActiveFilters =
    urlState.state.globalFilter.length > 0 ||
    urlState.state.sorting.length > 0 ||
    Object.values(urlState.state.columnFilters).some(Boolean);

  // Both tiers' controls are always rendered and CSS shows one, as the table's
  // toolbars do: a row of menus on a desktop, one button and its sheet on a
  // phone, where the menus would fill the first screen.
  const toolbar = (emptyColumns: EmptyColumns | undefined) => (
    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2 phone:flex-nowrap">
      <div className="relative w-full max-w-xs sm:w-56 phone:w-auto phone:max-w-none phone:flex-1">
        <SearchIcon className="pointer-events-none absolute top-1/2 left-2 h-4 w-4 -translate-y-1/2 text-ink-soft" />
        <Input
          type="search"
          placeholder="Search..."
          aria-label="Search the board"
          value={urlState.state.globalFilter}
          onChange={(event) => urlState.setGlobalFilter(event.target.value)}
          className="z-10 pl-8 coarse:h-11"
        />
      </div>
      <div className="contents phone:hidden">
        {boardFilterColumns.map((column) => (
          <FilterMenu
            key={column.param}
            config={column}
            value={filterValue(column, urlState.state.columnFilters)}
            onChange={(value) =>
              urlState.setColumnFilters(filterPatch(column, value))
            }
          />
        ))}
        {sortColumns.length > 0 && (
          <BoardSortMenu
            columns={sortColumns}
            sort={urlState.state.sorting[0] ?? RECENT_FIRST}
            onSort={(sort) => urlState.setSorting([sort])}
          />
        )}
        {savedViewsConfig && (
          <SavedViewsMenu
            savedViews={savedViewsConfig}
            query={urlState.viewQuery()}
            onApply={urlState.applyViewQuery}
          />
        )}
        {hasActiveFilters && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="text-ink-soft hover:text-ink coarse:min-h-11"
            onClick={() => urlState.resetView()}
          >
            <Restore className="h-3.5 w-3.5" aria-hidden />
            Reset
          </Button>
        )}
      </div>
      <div className="hidden phone:block">
        <FilterSheetButton
          filterColumns={boardFilterColumns}
          columnFilters={urlState.state.columnFilters}
          onFiltersChange={urlState.setColumnFilters}
          sortColumns={boardSortColumns(
            sortColumns,
            urlState.state.sorting[0],
            (sort) => urlState.setSorting(sort ? [sort] : [])
          )}
          defaultSort={RECENT_FIRST}
          activeGroupKey={null}
          savedViews={savedViewsConfig}
          onApplyView={urlState.applyViewQuery}
          viewQuery={urlState.viewQuery}
          emptyColumns={emptyColumns}
        />
      </div>
    </div>
  );

  const boardView = (
    <>
      <BoardView<EntityTableRow[K]>
        handle={boardRef}
        menuFor={cards.menuFor}
        onAddCard={canEdit && newRow ? onAddCard : undefined}
        fields={fields}
        statuses={statuses}
        fetchColumn={fetchColumn}
        toCard={toCard}
        toPeekRow={definition.toPeekRow}
        href={href}
        onMoveCard={onMoveCard}
        canEdit={canEdit}
        toPlay={kind === "track" ? toPlay : undefined}
        entityLabel={entityModule(kind).nouns.singular}
        queryKey={queryKey}
        toolbar={toolbar}
        defaultHideEmpty
      />
      {cards.dialogs}
    </>
  );
  if (kind !== "track") return boardView;

  // Grouped by status, the listing runs down each column and on to the next.
  const tracks = scope as EntityTableScope["track"] | undefined;
  return (
    <TrackPlayList
      projectId={projectId}
      query={() =>
        pageQueryOf({ ...effectiveFilters, group: "status" }, tracks)
      }
    >
      {boardView}
    </TrackPlayList>
  );
}
