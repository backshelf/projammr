"use client";

import {
  BOARD_SCOPE,
  type BoardDirection,
  type BoardSurface,
} from "@/components/commands/board";
import { useCommandScope } from "@/components/commands/provider";
import { resolvePeek, stepPeek } from "@/lib/peek-param";
import { useDragSensors } from "@/lib/drag-sensors";
import {
  type CollisionDetection,
  DndContext,
  type DragEndEvent,
  DragOverlay,
  type DragStartEvent,
  pointerWithin,
  rectIntersection,
  useDroppable,
} from "@dnd-kit/core";
import type { ActivityVocabularies } from "@/components/activity/ActivityList";
import type { ActionError, Status, TableEntityKind } from "@workspace/api/api";
import { isActionError } from "@workspace/api/lib/action-result";
import { Button } from "@workspace/ui/components/button";
import { useHaptics } from "@workspace/ui/components/haptics";
import { useCoarsePointer } from "@workspace/ui/hooks/use-coarse-pointer";
import { useLatestRef } from "@workspace/ui/hooks/use-latest-ref";
import { useIsMobile } from "@workspace/ui/hooks/use-mobile";
import { LayoutGroup, SPRING } from "@workspace/ui/lib/motion";
import { cn } from "@workspace/ui/lib/utils";
import {
  type FocusEvent,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
  useCallback,
  useEffect,
  useEffectEvent,
  useId,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";

import type { EmptyColumns } from "../cards/FilterSheet";
import { PeekPanel, type PeekRow } from "../PeekPanel";
import { inStatusOrder } from "@/components/status/status-order";
import { usePeekRow } from "../use-peek-row";
import { BoardCard } from "./BoardCard";
import { BoardColumn } from "./BoardColumn";
import type { CellValue } from "../generic-table-types";
import type { BoardCardData, BoardCardMenu, BoardHandle } from "./board-types";

/** Rows fetched per column per page — passed to callers' `fetchColumn`. */
export const BOARD_PAGE_SIZE = 50;

/** Synthetic column for rows with `statusId === null` (`status=0` server sentinel). */
const NO_STATUS: Status = {
  id: 0,
  projectId: 0,
  name: "No status",
  percentage: -1,
  rank: -1,
  description: null,
  colourHex: "var(--ink-soft)",
  createdAt: "",
  updatedAt: "",
};

type ColumnState<TRow> = {
  rows: TRow[];
  rowCount: number;
  page: number;
  loading: boolean;
  error: string | null;
  hasLoaded: boolean;
};

const EMPTY_COLUMN = {
  rows: [],
  rowCount: 0,
  page: 1,
  loading: true,
  error: null,
  hasLoaded: false,
};

const EMPTY_CARDS: BoardCardData[] = [];
const NOOP = () => {};
const MOVE_LAYOUT_SETTLE_MS =
  Math.ceil(SPRING.surface.visualDuration * 1000) + 100;

const columnCardsByMapper = new WeakMap<
  object,
  WeakMap<readonly unknown[], BoardCardData[]>
>();
const rowCardsByMapper = new WeakMap<object, WeakMap<object, BoardCardData>>();

function projectColumnCards<TRow extends { id: number }>(
  rows: readonly TRow[] | undefined,
  toCard: (row: TRow) => BoardCardData
): BoardCardData[] {
  if (!rows || rows.length === 0) return EMPTY_CARDS;
  let columnCache = columnCardsByMapper.get(toCard);
  if (!columnCache) {
    columnCache = new WeakMap();
    columnCardsByMapper.set(toCard, columnCache);
  }
  let cards = columnCache.get(rows);
  if (cards) return cards;

  let rowCache = rowCardsByMapper.get(toCard);
  if (!rowCache) {
    rowCache = new WeakMap();
    rowCardsByMapper.set(toCard, rowCache);
  }
  cards = rows.map((row) => {
    let card = rowCache.get(row);
    if (!card) {
      card = toCard(row);
      rowCache.set(row, card);
    }
    return card;
  });
  columnCache.set(rows, cards);
  return cards;
}

function findActiveCardLocation<TRow extends { id: number }>(
  focusedCardId: number | null,
  visibleStatuses: readonly Status[],
  columns: Record<number, ColumnState<TRow>>
) {
  if (focusedCardId != null) {
    for (let colIndex = 0; colIndex < visibleStatuses.length; colIndex += 1) {
      const status = visibleStatuses[colIndex]!;
      const rows = columns[status.id]?.rows ?? [];
      const cardIndex = rows.findIndex((row) => row.id === focusedCardId);
      if (cardIndex !== -1) {
        return {
          cardId: focusedCardId,
          statusId: status.id,
          colIndex,
          cardIndex,
        };
      }
    }
  }
  for (let colIndex = 0; colIndex < visibleStatuses.length; colIndex += 1) {
    const status = visibleStatuses[colIndex]!;
    const first = columns[status.id]?.rows[0];
    if (first) {
      return {
        cardId: first.id,
        statusId: status.id,
        colIndex,
        cardIndex: 0,
      };
    }
  }
  return null;
}

/**
 * Prioritize mobile status tab droppables under the pointer so a card dragged
 * onto the tab strip above the active column never loses to the larger column
 * bounding box beneath it.
 */
export const boardCollisionDetection: CollisionDetection = (args) => {
  const pointerCollisions = pointerWithin(args);
  const tabHit = pointerCollisions.find((collision) =>
    String(collision.id).startsWith("tab-")
  );
  if (tabHit) return [tabHit];
  if (pointerCollisions.length > 0) return pointerCollisions;
  return rectIntersection(args);
};

/** Resolves a column or mobile tab droppable target to its numeric status id. */
export function resolveBoardDropStatusId(
  over: DragEndEvent["over"]
): number | null {
  if (!over) return null;
  const fromData = over.data.current?.statusId;
  if (typeof fromData === "number" && Number.isFinite(fromData)) {
    return fromData;
  }
  const parsed = Number(over.id);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * One mobile status tab pill. Doubles as a `@dnd-kit/core` droppable target so
 * dragging a card by its grip handle onto any status pill on `<768px` moves
 * the card into that column, with haptic feedback and automatic horizontal
 * scrolling into view when hovered during a drag.
 */
function BoardStatusTab({
  status,
  count,
  countPending,
  selected,
  tabId,
  panelId,
  canEdit,
  draggingCard,
  onSelect,
  onKeyDown,
  registerRef,
}: {
  status: Status;
  count: number;
  countPending: boolean;
  selected: boolean;
  tabId: string;
  panelId: string;
  canEdit: boolean;
  draggingCard: boolean;
  onSelect: () => void;
  onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void;
  registerRef: (node: HTMLButtonElement | null) => void;
}) {
  const droppableEnabled = status.id !== 0 && canEdit;
  const { setNodeRef, isOver } = useDroppable({
    id: `tab-${status.id}`,
    data: { statusId: status.id },
    disabled: !droppableEnabled,
  });
  const haptic = useHaptics();
  const elRef = useRef<HTMLButtonElement | null>(null);
  const wasOverRef = useRef(false);

  useEffect(() => {
    if (isOver && !wasOverRef.current) {
      haptic();
      elRef.current?.scrollIntoView?.({
        behavior: "smooth",
        block: "nearest",
        inline: "center",
      });
    }
    wasOverRef.current = isOver;
  }, [isOver, haptic]);

  const setRefs = useCallback(
    (node: HTMLButtonElement | null) => {
      elRef.current = node;
      setNodeRef(node);
      registerRef(node);
    },
    [setNodeRef, registerRef]
  );

  return (
    <button
      ref={setRefs}
      id={tabId}
      type="button"
      role="tab"
      aria-selected={selected}
      aria-controls={panelId}
      tabIndex={selected ? 0 : -1}
      data-drop-over={isOver || undefined}
      data-droppable-tab={droppableEnabled ? "true" : undefined}
      onClick={onSelect}
      onKeyDown={onKeyDown}
      className={cn(
        "inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border px-3 text-small font-medium motion-ink focus-visible:focus-ring",
        isOver
          ? "scale-[1.03] border-art bg-art/15 text-ink ring-2 ring-art"
          : selected
            ? "border-ink bg-ink text-paper"
            : cn(
                "border-rule bg-paper text-ink-soft hover:text-ink",
                draggingCard && droppableEnabled && "border-rule-strong"
              )
      )}
    >
      <span className="truncate">{status.name}</span>
      {countPending ? (
        <span aria-hidden="true" className="text-micro tabular-nums opacity-50">
          —
        </span>
      ) : (
        <span className="text-micro tabular-nums opacity-80">{count}</span>
      )}
    </button>
  );
}

/**
 * A kanban board over the same rows the list view shows, grouped into one
 * column per status. Each column paginates independently through the
 * project's existing filtered/paginated list endpoint — there is no
 * board-specific server query, since fetching one status at a time already
 * gives an exact per-column count and page.
 */
export function BoardView<TRow extends { id: number }>({
  statuses,
  fetchColumn,
  toCard,
  toPeekRow,
  href,
  onMoveCard,
  entityLabel,
  canEdit = true,
  toPlay,
  queryKey = "",
  toolbar,
  defaultHideEmpty = false,
  handle,
  menuFor,
  onAddCard,
  fields,
}: {
  statuses: Status[];
  fetchColumn: (
    statusId: number,
    page: number
  ) => Promise<{ rows: TRow[]; rowCount: number } | ActionError>;
  toCard: (row: TRow) => BoardCardData;
  toPeekRow: (row: TRow) => PeekRow;
  href: (row: TRow) => string;
  onMoveCard: (rowId: number, newStatusId: number) => Promise<boolean>;
  entityLabel: string;
  canEdit?: boolean;
  toPlay?: (row: TRow) => {
    kind: "track" | "collection";
    id: number;
    title?: string;
    noAudio?: boolean;
  } | null;
  /** Serialized filter/scope key; changes invalidate in-flight responses and refetch page 1 of every column. */
  queryKey?: string;
  /** Shared search, filter, and saved-view controls rendered above the
   *  columns. It is handed the board's empty columns while there are any to
   *  hide, for the phone's sheet; the button beside it is the desktop's. */
  toolbar?: (emptyColumns: EmptyColumns | undefined) => ReactNode;
  /** Collapse empty status columns on load while keeping a toggle to show them. */
  defaultHideEmpty?: boolean;
  /** What the host may do to the cards; see {@link BoardHandle}. */
  handle?: Ref<BoardHandle>;
  /** Builds a card's full row menu; without one it only opens and moves. */
  menuFor?: (row: TRow) => BoardCardMenu;
  /** Creates a row with the column's status; resolves whether it was. */
  onAddCard?: (statusId: number, title: string) => Promise<boolean>;
  /** Saving a card's fields other than its status, from its menu and the
   *  panel; without it neither offers them. */
  fields?: {
    onSave: (
      rowId: number,
      field: string,
      value: CellValue
    ) => Promise<boolean>;
    /** The row as it reads once `field` holds `value`. */
    patch: (row: TRow, field: string, value: CellValue) => TRow;
    /** The field a rename writes. */
    titleField: string;
    kind: TableEntityKind;
    projectId: number;
    vocabularies?: ActivityVocabularies;
  };
}) {
  const realStatuses = useMemo(() => inStatusOrder(statuses), [statuses]);
  const orderedStatuses = useMemo(
    () => [NO_STATUS, ...realStatuses],
    [realStatuses]
  );
  const statusIdsKey = orderedStatuses.map((s) => s.id).join(",");

  const [columns, setColumns] = useState<Record<number, ColumnState<TRow>>>({});
  const [prevQueryKey, setPrevQueryKey] = useState(queryKey);
  if (prevQueryKey !== queryKey) {
    setPrevQueryKey(queryKey);
    setColumns({});
  }
  const [activeCard, setActiveCard] = useState<BoardCardData | null>(null);
  const [hideEmpty, setHideEmpty] = useState(defaultHideEmpty);
  const [mobileColumnId, setMobileColumnId] = useState<number>(
    () => realStatuses[0]?.id ?? orderedStatuses[0]?.id ?? 0
  );
  const resolvedMobileId = orderedStatuses.some((s) => s.id === mobileColumnId)
    ? mobileColumnId
    : (realStatuses[0]?.id ?? orderedStatuses[0]?.id ?? 0);
  const epochsRef = useRef<Map<number, number>>(new Map());
  const columnsRef = useLatestRef(columns);

  // Fetches a page and stores it behind a per-column epoch so stale responses
  // from an earlier filter/scope query are discarded and paginated rows never
  // duplicate cards that were moved across columns.
  const storePage = useCallback(
    (statusId: number, page: number) => {
      const epoch = (epochsRef.current.get(statusId) ?? 0) + 1;
      epochsRef.current.set(statusId, epoch);
      return fetchColumn(statusId, page)
        .then((result) => {
          if (epochsRef.current.get(statusId) !== epoch) return;
          if (isActionError(result)) {
            const message = result.error.trim() || "Network request failed.";
            setColumns((prev) => ({
              ...prev,
              [statusId]: {
                ...(prev[statusId] ?? EMPTY_COLUMN),
                loading: false,
                error: message,
              },
            }));
            return;
          }
          setColumns((prev) => {
            const existing = prev[statusId]?.rows ?? [];
            let nextRows: TRow[];
            if (page === 1) {
              nextRows = result.rows;
            } else {
              const seen = new Set(existing.map((row) => row.id));
              nextRows = [
                ...existing,
                ...result.rows.filter((row) => !seen.has(row.id)),
              ];
            }
            return {
              ...prev,
              [statusId]: {
                rows: nextRows,
                rowCount: result.rowCount,
                page,
                loading: false,
                error: null,
                hasLoaded: true,
              },
            };
          });
        })
        .catch((err: unknown) => {
          if (epochsRef.current.get(statusId) !== epoch) return;
          const message =
            err instanceof Error && err.message.trim()
              ? err.message
              : "Network request failed.";
          setColumns((prev) => ({
            ...prev,
            [statusId]: {
              ...(prev[statusId] ?? EMPTY_COLUMN),
              loading: false,
              error: message,
            },
          }));
        });
    },
    [fetchColumn]
  );

  const loadColumn = useCallback(
    (statusId: number, page: number) => {
      setColumns((prev) => ({
        ...prev,
        [statusId]: {
          ...(prev[statusId] ?? EMPTY_COLUMN),
          loading: true,
          error: null,
        },
      }));
      void storePage(statusId, page);
    },
    [storePage]
  );

  // Refetch every column whenever the status list or serialized filter/scope
  // query changes, clearing stale rows first so previous filter results never
  // linger alongside the new query.
  const loadFirstPage = useEffectEvent((statusId: number) => {
    void storePage(statusId, 1);
  });

  useEffect(() => {
    for (const id of statusIdsKey.split(",")) {
      if (id) loadFirstPage(Number(id));
    }
  }, [statusIdsKey, queryKey]);

  /** Reads a column again as far down as it was loaded, keeping its cards on
   *  show meanwhile. */
  const refreshColumn = useCallback(
    async (statusId: number) => {
      const epoch = (epochsRef.current.get(statusId) ?? 0) + 1;
      epochsRef.current.set(statusId, epoch);
      const pages = columnsRef.current[statusId]?.page ?? 1;
      const results = await Promise.all(
        Array.from({ length: pages }, (_, index) =>
          fetchColumn(statusId, index + 1).catch(() => null)
        )
      );
      if (epochsRef.current.get(statusId) !== epoch) return;
      const rows = new Map<number, TRow>();
      let rowCount = 0;
      for (const result of results) {
        if (!result || isActionError(result)) {
          toast.error("Couldn't refresh the board");
          setColumns((prev) => ({
            ...prev,
            [statusId]: { ...(prev[statusId] ?? EMPTY_COLUMN), loading: false },
          }));
          return;
        }
        rowCount = result.rowCount;
        for (const row of result.rows) rows.set(row.id, row);
      }
      setColumns((prev) => ({
        ...prev,
        [statusId]: {
          rows: [...rows.values()],
          rowCount,
          page: pages,
          loading: false,
          error: null,
          hasLoaded: true,
        },
      }));
    },
    [fetchColumn, columnsRef]
  );

  const allRows = useMemo(
    () => Object.values(columns).flatMap((c) => c.rows),
    [columns]
  );

  const [peekId, setPeekId] = usePeekRow(true);
  const [renaming, setRenaming] = useState(false);
  const { row: peekedRow, index: peekIndex } = resolvePeek(allRows, peekId);
  // Each column paginates on its own; the board has no single "more past the
  // window" to report, so previous/next clamp at the ends rather than load.
  const prevId = stepPeek(allRows, peekIndex, -1, { hasMore: false });
  const nextId = stepPeek(allRows, peekIndex, 1, { hasMore: false });

  const baseId = useId();
  const isMobile = useIsMobile();
  const coarsePointer = useCoarsePointer();
  const tabMapRef = useRef<Map<number, HTMLButtonElement | null>>(new Map());
  const boardRef = useRef<HTMLDivElement | null>(null);
  const cardMapRef = useRef<Map<number, HTMLDivElement | null>>(new Map());
  const pendingFocusCardIdRef = useRef<number | null>(null);
  const focusInBoardRef = useRef(false);
  const moveLayoutTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [focusInBoard, setFocusInBoard] = useState(false);
  const [focusedCardId, setFocusedCardId] = useState<number | null>(null);
  const [openMenuCardId, setOpenMenuCardId] = useState<number | null>(null);
  const [activeMove, setActiveMove] = useState<{
    sourceStatusId: number;
    targetStatusId: number;
  } | null>(null);
  const sensors = useDragSensors();

  useEffect(() => {
    return () => {
      if (moveLayoutTimerRef.current !== null) {
        clearTimeout(moveLayoutTimerRef.current);
      }
    };
  }, []);

  const armMoveLayout = useCallback(
    (sourceStatusId: number, targetStatusId: number) => {
      if (moveLayoutTimerRef.current !== null) {
        clearTimeout(moveLayoutTimerRef.current);
      }
      setActiveMove({ sourceStatusId, targetStatusId });
      moveLayoutTimerRef.current = setTimeout(() => {
        moveLayoutTimerRef.current = null;
        setActiveMove(null);
      }, MOVE_LAYOUT_SETTLE_MS);
    },
    []
  );

  const registerCardRef = useCallback(
    (cardId: number, node: HTMLDivElement | null) => {
      if (node) cardMapRef.current.set(cardId, node);
      else cardMapRef.current.delete(cardId);
    },
    []
  );

  const handleMenuOpenChange = useCallback((cardId: number, open: boolean) => {
    setOpenMenuCardId((current) => {
      if (open) return cardId;
      return current === cardId ? null : current;
    });
  }, []);

  const handleTabKeyDown = useCallback(
    (index: number, event: KeyboardEvent<HTMLButtonElement>) => {
      const count = orderedStatuses.length;
      if (count === 0) return;
      let nextIndex: number | null = null;
      if (event.key === "ArrowRight") nextIndex = (index + 1) % count;
      else if (event.key === "ArrowLeft")
        nextIndex = (index - 1 + count) % count;
      else if (event.key === "Home") nextIndex = 0;
      else if (event.key === "End") nextIndex = count - 1;
      if (nextIndex === null) return;

      event.preventDefault();
      const nextStatus = orderedStatuses[nextIndex];
      if (!nextStatus) return;
      setMobileColumnId(nextStatus.id);
      tabMapRef.current.get(nextStatus.id)?.focus();
    },
    [orderedStatuses]
  );

  const moveCardBetweenColumns = useCallback(
    async (
      rowId: number,
      sourceStatusId: number,
      targetStatusId: number
    ): Promise<boolean> => {
      if (sourceStatusId === targetStatusId || targetStatusId === 0) {
        return false;
      }

      const movedRow = columnsRef.current[sourceStatusId]?.rows.find(
        (r) => r.id === rowId
      );
      if (!movedRow) return false;

      setOpenMenuCardId((current) => (current === rowId ? null : current));
      armMoveLayout(sourceStatusId, targetStatusId);

      const hadBoardFocus =
        focusInBoardRef.current ||
        Boolean(
          boardRef.current &&
          document.activeElement &&
          boardRef.current.contains(document.activeElement)
        );
      if (hadBoardFocus) {
        pendingFocusCardIdRef.current = rowId;
        setFocusedCardId(rowId);
      }

      const targetStatus = realStatuses.find((s) => s.id === targetStatusId);
      const updatedRow: TRow = targetStatus
        ? {
            ...movedRow,
            ...("status" in movedRow ? { status: targetStatus } : {}),
            ...("statusId" in movedRow ? { statusId: targetStatus.id } : {}),
          }
        : movedRow;

      setColumns((prev) => ({
        ...prev,
        [sourceStatusId]: {
          ...(prev[sourceStatusId] ?? EMPTY_COLUMN),
          rows: (prev[sourceStatusId]?.rows ?? []).filter(
            (r) => r.id !== rowId
          ),
          rowCount: (prev[sourceStatusId]?.rowCount ?? 1) - 1,
        },
        [targetStatusId]: {
          ...(prev[targetStatusId] ?? EMPTY_COLUMN),
          rows: [
            updatedRow,
            ...(prev[targetStatusId]?.rows ?? []).filter((r) => r.id !== rowId),
          ],
          rowCount: (prev[targetStatusId]?.rowCount ?? 0) + 1,
        },
      }));

      let ok: boolean;
      try {
        ok = await onMoveCard(rowId, targetStatusId);
      } catch {
        ok = false;
      }
      if (ok) return true;

      toast.error(`Failed to move ${entityLabel}`);
      const cardStillFocused =
        document.activeElement === cardMapRef.current.get(rowId) ||
        (focusInBoardRef.current &&
          (document.activeElement === document.body ||
            document.activeElement == null));
      if (cardStillFocused) {
        pendingFocusCardIdRef.current = rowId;
        setFocusedCardId(rowId);
      }
      armMoveLayout(sourceStatusId, targetStatusId);
      setColumns((prev) => ({
        ...prev,
        [sourceStatusId]: {
          ...(prev[sourceStatusId] ?? EMPTY_COLUMN),
          rows: [
            movedRow,
            ...(prev[sourceStatusId]?.rows ?? []).filter((r) => r.id !== rowId),
          ],
          rowCount: (prev[sourceStatusId]?.rowCount ?? 0) + 1,
        },
        [targetStatusId]: {
          ...(prev[targetStatusId] ?? EMPTY_COLUMN),
          rows: (prev[targetStatusId]?.rows ?? []).filter(
            (r) => r.id !== rowId
          ),
          rowCount: (prev[targetStatusId]?.rowCount ?? 1) - 1,
        },
      }));
      return false;
    },
    [columnsRef, realStatuses, onMoveCard, entityLabel, armMoveLayout]
  );

  const saveField = useCallback(
    async (rowId: number, field: string, value: CellValue) => {
      const column = Object.entries(columnsRef.current).find(([, { rows }]) =>
        rows.some((row) => row.id === rowId)
      );
      if (!column) return false;
      const statusId = Number(column[0]);
      if (field === "statusId") {
        return moveCardBetweenColumns(rowId, statusId, Number(value));
      }
      if (!fields) return false;
      setColumns((prev) => {
        const held = prev[statusId];
        if (!held) return prev;
        return {
          ...prev,
          [statusId]: {
            ...held,
            rows: held.rows.map((row) =>
              row.id === rowId ? fields.patch(row, field, value) : row
            ),
          },
        };
      });
      const ok = await fields.onSave(rowId, field, value).catch(() => false);
      if (!ok) void refreshColumn(statusId);
      return ok;
    },
    [columnsRef, fields, moveCardBetweenColumns, refreshColumn]
  );

  useImperativeHandle(
    handle,
    () => ({
      openPeek: setPeekId,
      setRenaming,
      saveField,
      refresh: () => {
        for (const id of Object.keys(columnsRef.current)) {
          void refreshColumn(Number(id));
        }
      },
    }),
    [setPeekId, saveField, columnsRef, refreshColumn]
  );

  const menuForRef = useLatestRef(menuFor);
  const cardMenu = useCallback(
    (rowId: number) => {
      const row = Object.values(columnsRef.current)
        .flatMap(({ rows }) => rows)
        .find(({ id }) => id === rowId);
      return row ? (menuForRef.current?.(row) ?? null) : null;
    },
    [columnsRef, menuForRef]
  );

  const addCardRef = useLatestRef(onAddCard);
  const handleAdd = useCallback(
    async (statusId: number, title: string) => {
      const ok = (await addCardRef.current?.(statusId, title)) ?? false;
      if (ok) await refreshColumn(statusId);
      return ok;
    },
    [addCardRef, refreshColumn]
  );

  const handleLoadMore = useCallback(
    (statusId: number) => {
      const column = columnsRef.current[statusId];
      loadColumn(statusId, (column?.page ?? 1) + 1);
    },
    [columnsRef, loadColumn]
  );

  const handleRetry = useCallback(
    (statusId: number) => {
      const column = columnsRef.current[statusId];
      loadColumn(
        statusId,
        (column?.rows.length ?? 0) > 0 ? (column?.page ?? 1) + 1 : 1
      );
    },
    [columnsRef, loadColumn]
  );

  const handleMoveTo = useCallback(
    (rowId: number, sourceStatusId: number, targetStatusId: number) => {
      void moveCardBetweenColumns(rowId, sourceStatusId, targetStatusId);
    },
    [moveCardBetweenColumns]
  );

  const handleDragStart = useCallback(
    (event: DragStartEvent) => {
      const rowId = Number(event.active.id);
      const sourceStatusId = event.active.data.current?.statusId as
        number | undefined;
      const currentColumns = columnsRef.current;
      const row =
        sourceStatusId != null
          ? currentColumns[sourceStatusId]?.rows.find((r) => r.id === rowId)
          : Object.values(currentColumns)
              .flatMap((c) => c.rows)
              .find((r) => r.id === rowId);
      setActiveCard(row ? toCard(row) : null);
    },
    [columnsRef, toCard]
  );

  const handleDragCancel = useCallback(() => setActiveCard(null), []);

  const handleDragEnd = useCallback(
    (event: DragEndEvent) => {
      setActiveCard(null);
      const { active, over } = event;
      const targetStatusId = resolveBoardDropStatusId(over);
      if (targetStatusId === null) return;
      const rowId = Number(active.id);
      const sourceStatusId = active.data.current?.statusId as
        number | undefined;
      if (sourceStatusId == null) return;
      void moveCardBetweenColumns(rowId, sourceStatusId, targetStatusId);
    },
    [moveCardBetweenColumns]
  );

  const peekColumnId = useMemo(() => {
    if (!peekedRow) return undefined;
    for (const status of orderedStatuses) {
      if (columns[status.id]?.rows.some((r) => r.id === peekedRow.id)) {
        return status.id;
      }
    }
    return undefined;
  }, [peekedRow, orderedStatuses, columns]);

  const emptyColumnIds = useMemo(() => {
    const ids = new Set<number>();
    for (const status of orderedStatuses) {
      const col = columns[status.id];
      if (
        col &&
        col.hasLoaded &&
        !col.loading &&
        col.error == null &&
        col.rowCount === 0
      ) {
        ids.add(status.id);
      }
    }
    return ids;
  }, [orderedStatuses, columns]);

  const hasNonEmptyColumn = useMemo(
    () =>
      orderedStatuses.some((status) => {
        const col = columns[status.id];
        return col != null && !col.loading && col.rowCount > 0;
      }),
    [orderedStatuses, columns]
  );

  const emptyColumns: EmptyColumns | undefined =
    emptyColumnIds.size > 0 && hasNonEmptyColumn
      ? {
          count: emptyColumnIds.size,
          hidden: hideEmpty,
          onToggle: () => setHideEmpty((hidden) => !hidden),
        }
      : undefined;

  // During a drag, reveal every column so any status remains a drop target.
  const hidingEmpty =
    hideEmpty &&
    activeCard == null &&
    hasNonEmptyColumn &&
    emptyColumnIds.size > 0;
  const visibleStatuses = useMemo(
    () =>
      hidingEmpty
        ? orderedStatuses.filter((status) => !emptyColumnIds.has(status.id))
        : orderedStatuses,
    [hidingEmpty, orderedStatuses, emptyColumnIds]
  );

  const activeMobileId = visibleStatuses.some((s) => s.id === resolvedMobileId)
    ? resolvedMobileId
    : (visibleStatuses[0]?.id ?? resolvedMobileId);

  const activeCardLocation = useMemo(
    () => findActiveCardLocation(focusedCardId, visibleStatuses, columns),
    [focusedCardId, visibleStatuses, columns]
  );

  const activeCardId = activeCardLocation?.cardId ?? null;

  const adjacentTargetStatusId = useCallback(
    (sourceStatusId: number, delta: -1 | 1): number | null => {
      if (!canEdit || realStatuses.length === 0) return null;
      if (sourceStatusId === 0) {
        return delta === 1 ? (realStatuses[0]?.id ?? null) : null;
      }
      const idx = realStatuses.findIndex((s) => s.id === sourceStatusId);
      if (idx === -1) return null;
      return realStatuses[idx + delta]?.id ?? null;
    },
    [canEdit, realStatuses]
  );

  // Restore focus to the moved (or fallback) card after React remounts it in
  // its destination or origin column on optimistic move or rollback.
  useEffect(() => {
    const pendingId = pendingFocusCardIdRef.current;
    if (pendingId === null) return;
    pendingFocusCardIdRef.current = null;
    const targetId = cardMapRef.current.has(pendingId)
      ? pendingId
      : activeCardId;
    if (targetId == null) return;
    const el = cardMapRef.current.get(targetId);
    if (el) {
      el.focus();
      el.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    }
  }, [columns, visibleStatuses, activeCardId]);

  const boardMoves = useLatestRef({
    moveFocus: (direction: BoardDirection, count = 1) => {
      if (!activeCardLocation) return;
      const { colIndex, cardIndex } = activeCardLocation;
      let targetCardId: number | null = null;

      if (direction === "down" || direction === "up") {
        const status = visibleStatuses[colIndex];
        const rows = status ? (columns[status.id]?.rows ?? []) : [];
        if (rows.length === 0) return;
        const step = direction === "down" ? count : -count;
        const nextIdx = Math.max(
          0,
          Math.min(rows.length - 1, cardIndex + step)
        );
        targetCardId = rows[nextIdx]?.id ?? null;
      } else {
        const step = direction === "right" ? 1 : -1;
        for (
          let nextCol = colIndex + step;
          nextCol >= 0 && nextCol < visibleStatuses.length;
          nextCol += step
        ) {
          const status = visibleStatuses[nextCol]!;
          const rows = columns[status.id]?.rows ?? [];
          if (rows.length > 0) {
            const nextIdx = Math.min(cardIndex, rows.length - 1);
            targetCardId = rows[nextIdx]?.id ?? null;
            break;
          }
        }
      }

      if (targetCardId == null) return;
      setFocusedCardId(targetCardId);
      const el = cardMapRef.current.get(targetCardId);
      el?.focus();
      el?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    },
    open: () => {
      if (activeCardId != null) setPeekId(activeCardId);
    },
    moveCard: (delta: -1 | 1) => {
      if (!activeCardLocation) return;
      const targetStatusId = adjacentTargetStatusId(
        activeCardLocation.statusId,
        delta
      );
      if (targetStatusId == null) return;
      void moveCardBetweenColumns(
        activeCardLocation.cardId,
        activeCardLocation.statusId,
        targetStatusId
      );
    },
  });

  const canMoveLeft = Boolean(
    activeCardLocation &&
    adjacentTargetStatusId(activeCardLocation.statusId, -1) != null
  );
  const canMoveRight = Boolean(
    activeCardLocation &&
    adjacentTargetStatusId(activeCardLocation.statusId, 1) != null
  );

  const boardSurface = useMemo<BoardSurface>(
    () => ({
      moveFocus: (direction, count) =>
        boardMoves.current.moveFocus(direction, count),
      open: activeCardId != null ? () => boardMoves.current.open() : null,
      moveCard:
        canEdit && activeCardId != null
          ? (delta) => boardMoves.current.moveCard(delta)
          : null,
      canMoveLeft,
      canMoveRight,
    }),
    [boardMoves, activeCardId, canEdit, canMoveLeft, canMoveRight]
  );

  useCommandScope(
    BOARD_SCOPE,
    boardSurface,
    !isMobile && focusInBoard && peekedRow == null && openMenuCardId === null
  );

  const handleBoardFocus = useCallback(() => {
    focusInBoardRef.current = true;
    setFocusInBoard(true);
  }, []);

  const cardsByStatus = useMemo(() => {
    const map = new Map<number, BoardCardData[]>();
    for (const status of orderedStatuses) {
      map.set(status.id, projectColumnCards(columns[status.id]?.rows, toCard));
    }
    return map;
  }, [orderedStatuses, columns, toCard]);

  const moveTargetsByStatus = useMemo(() => {
    const map = new Map<number, Status[]>();
    for (const status of orderedStatuses) {
      map.set(
        status.id,
        realStatuses.filter((target) => target.id !== status.id)
      );
    }
    return map;
  }, [orderedStatuses, realStatuses]);

  const handleBoardBlur = useCallback((event: FocusEvent<HTMLDivElement>) => {
    if (
      pendingFocusCardIdRef.current === null &&
      !event.currentTarget.contains(event.relatedTarget)
    ) {
      focusInBoardRef.current = false;
      setFocusInBoard(false);
    }
  }, []);

  return (
    <>
      {(toolbar || emptyColumns) && (
        <div
          data-slot="board-toolbar"
          className="mb-3 flex flex-wrap items-center gap-2"
        >
          {toolbar?.(emptyColumns)}
          {emptyColumns && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-pressed={emptyColumns.hidden}
              className={cn(
                "ml-auto text-ink-soft hover:text-ink coarse:min-h-11",
                toolbar && "phone:hidden"
              )}
              onClick={emptyColumns.onToggle}
            >
              {emptyColumns.hidden
                ? `Show ${emptyColumns.count} empty ${emptyColumns.count === 1 ? "column" : "columns"}`
                : "Hide empty columns"}
            </Button>
          )}
        </div>
      )}
      <DndContext
        sensors={sensors}
        collisionDetection={boardCollisionDetection}
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
        onDragCancel={handleDragCancel}
      >
        <div
          role="tablist"
          aria-label="Board columns"
          // Kept in view on a phone, where it is what names the open column.
          className="sticky top-0 z-10 -mx-(--gutter) flex items-center gap-1.5 overflow-x-auto bg-paper px-(--gutter) pt-1 pb-3 md:hidden"
        >
          {visibleStatuses.map((status, index) => {
            const column = columns[status.id];
            const countPending =
              !column ||
              ((column.loading || column.error != null) &&
                column.rows.length === 0);
            return (
              <BoardStatusTab
                key={status.id}
                status={status}
                count={column?.rowCount ?? 0}
                countPending={countPending}
                selected={status.id === activeMobileId}
                tabId={`${baseId}-tab-${status.id}`}
                panelId={`${baseId}-panel-${status.id}`}
                canEdit={canEdit}
                draggingCard={activeCard != null}
                onSelect={() => setMobileColumnId(status.id)}
                onKeyDown={(event) => handleTabKeyDown(index, event)}
                registerRef={(node) => {
                  tabMapRef.current.set(status.id, node);
                }}
              />
            );
          })}
        </div>
        {/* One group across every column, so a card leaving one and arriving
            in another is measured as the same card travelling. */}
        <LayoutGroup>
          <div
            ref={boardRef}
            onFocus={handleBoardFocus}
            onBlur={handleBoardBlur}
            className="flex snap-x snap-mandatory scroll-px-(--gutter) gap-3 overflow-x-auto pb-4 md:snap-none"
          >
            {visibleStatuses.map((status) => {
              const column = columns[status.id];
              const layoutEnabled =
                activeMove != null &&
                (activeMove.sourceStatusId === status.id ||
                  activeMove.targetStatusId === status.id);
              return (
                <BoardColumn
                  key={status.id}
                  status={status}
                  cards={cardsByStatus.get(status.id) ?? EMPTY_CARDS}
                  rowCount={column?.rowCount ?? 0}
                  loading={column?.loading ?? true}
                  error={column?.error ?? null}
                  hasMore={(column?.rows.length ?? 0) < (column?.rowCount ?? 0)}
                  onLoadMore={handleLoadMore}
                  onRetry={handleRetry}
                  onOpen={setPeekId}
                  entityLabel={entityLabel}
                  moveTargets={moveTargetsByStatus.get(status.id)}
                  onMoveTo={handleMoveTo}
                  menuFor={menuFor ? cardMenu : undefined}
                  onAdd={onAddCard ? handleAdd : undefined}
                  canEdit={canEdit}
                  isMobile={isMobile}
                  coarsePointer={coarsePointer}
                  layoutEnabled={layoutEnabled}
                  panelId={`${baseId}-panel-${status.id}`}
                  tabId={`${baseId}-tab-${status.id}`}
                  activeCardId={
                    activeCardLocation?.statusId === status.id
                      ? activeCardLocation.cardId
                      : null
                  }
                  onCardFocus={setFocusedCardId}
                  registerCardRef={registerCardRef}
                  onMenuOpenChange={handleMenuOpenChange}
                  className={
                    status.id !== activeMobileId ? "hidden md:flex" : undefined
                  }
                />
              );
            })}
          </div>
        </LayoutGroup>
        <DragOverlay>
          {activeCard ? (
            <BoardCard
              card={activeCard}
              columnId={0}
              onOpen={NOOP}
              isMobile={isMobile}
              coarsePointer={coarsePointer}
              overlay
            />
          ) : null}
        </DragOverlay>
      </DndContext>
      <PeekPanel
        row={peekedRow ? toPeekRow(peekedRow) : null}
        onClose={() => {
          setRenaming(false);
          setPeekId(null);
        }}
        rename={
          canEdit && fields && peekedRow
            ? {
                active: renaming,
                onSave: (title) =>
                  saveField(peekedRow.id, fields.titleField, title),
                onEnd: () => setRenaming(false),
              }
            : undefined
        }
        fieldEdit={
          canEdit && fields && peekedRow
            ? {
                kind: fields.kind,
                onSave: (field, value) => saveField(peekedRow.id, field, value),
              }
            : undefined
        }
        activity={
          fields && {
            projectId: fields.projectId,
            kind: fields.kind,
            vocabularies: fields.vocabularies,
          }
        }
        href={peekedRow ? href(peekedRow) : "#"}
        entityLabel={entityLabel}
        play={peekedRow ? (toPlay?.(peekedRow) ?? null) : null}
        statusEdit={
          canEdit &&
          peekedRow &&
          peekColumnId != null &&
          realStatuses.length > 0
            ? {
                statuses: realStatuses,
                onSelect: (newStatusId) =>
                  moveCardBetweenColumns(
                    peekedRow.id,
                    peekColumnId,
                    newStatusId
                  ),
              }
            : undefined
        }
        onPrevious={
          prevId != null && prevId !== "load" ? () => setPeekId(prevId) : null
        }
        onNext={
          nextId != null && nextId !== "load" ? () => setPeekId(nextId) : null
        }
      />
    </>
  );
}
