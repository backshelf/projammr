"use client";

import {
  BOARD_PAGE_SIZE,
  BoardView,
} from "@/components/tables/board/BoardView";
import { EMPTY_LIST } from "@/components/tables/entity-table-props";
import { FilterMenu } from "@/components/tables/filter-controls";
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
import { useEntityMutations } from "@/hooks/use-entity-mutations";
import { useProjectRole } from "@/hooks/use-project-role";
import {
  TABLE_PARAM,
  isFilterParam,
  type TableSearchParams,
} from "@/lib/table-params";
import { useHydrated } from "@workspace/ui/hooks/use-hydrated";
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
import { useCallback, useMemo } from "react";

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

  const mutations = useEntityMutations(kind, projectId);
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

  const parts = definition.useParts(tableCtx);
  const boardFilterColumns = useMemo(
    () =>
      (parts.filterColumns ?? []).filter((column) => column.param !== "status"),
    [parts.filterColumns]
  );

  const savedViewsConfig = useSavedViews(projectId, kind, savedViews, me ?? "");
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
      const track = row as { id: number; title?: string };
      return { kind: "track" as const, id: track.id, title: track.title };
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
      mutations.onCellSave(rowId, "statusId", newStatusId),
    [mutations]
  );

  const hasActiveFilters =
    urlState.state.globalFilter.length > 0 ||
    Object.values(urlState.state.columnFilters).some(Boolean);

  const toolbar = (
    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
      <div className="relative w-full max-w-xs sm:w-56">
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
      {boardFilterColumns.map((column) => (
        <FilterMenu
          key={column.param}
          config={column}
          value={urlState.state.columnFilters[column.param] ?? null}
          onChange={(value) => urlState.setColumnFilter(column.param, value)}
        />
      ))}
      {savedViewsConfig && (
        <SavedViewsMenu
          views={savedViewsConfig.views}
          me={savedViewsConfig.me}
          onApply={(query) => urlState.applyViewQuery(query)}
          onSave={(name) => savedViewsConfig.onSave(name, urlState.viewQuery())}
          onDelete={savedViewsConfig.onDelete}
          onShare={savedViewsConfig.onShare}
          defaultViewId={savedViewsConfig.defaultViewId}
          onSetDefault={savedViewsConfig.onSetDefault}
          onClearDefault={savedViewsConfig.onClearDefault}
        />
      )}
      {hasActiveFilters && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="text-ink-soft hover:text-ink coarse:min-h-11"
          onClick={() => urlState.applyViewQuery("")}
        >
          <Restore className="h-3.5 w-3.5" aria-hidden />
          Reset
        </Button>
      )}
    </div>
  );

  return (
    <BoardView<EntityTableRow[K]>
      statuses={statuses}
      fetchColumn={fetchColumn}
      toCard={board.toCard}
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
  );
}
