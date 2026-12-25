"use client";

import { useDragSensors } from "@/lib/drag-sensors";
import {
  closestCenter,
  DndContext,
  type DragEndEvent,
  type Modifier,
} from "@dnd-kit/core";
import {
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { GripVertical } from "@backshelf/icons";
import type { RowData } from "@tanstack/react-table";
import { cn } from "@workspace/ui/lib/utils";
import {
  type ReactNode,
  type SyntheticEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
} from "react";

import { useDataTableConfig } from "../data-table-context";
import { rowIdOf } from "../row-id";
import { RowDragHandleContext } from "../row-reorder-context";

const vertically: Modifier = ({ transform }) => ({ ...transform, x: 0 });

/** Keeps a press on the handle from selecting or opening the cell around it. */
const keepFromCell = (event: SyntheticEvent) => event.stopPropagation();

/**
 * Drags the table row it sits in. It is the mouse's way to reorder: "Move up"
 * and "Move down" in the row's menu are the keyboard's and the finger's, so
 * the handle is hidden from both.
 *
 * The row's element belongs to `GridRow`, which is memoised and knows nothing
 * of dragging; the handle finds it and moves it while a drag is on.
 */
function RowDragHandle({ rowId }: { rowId: number }) {
  const handleRef = useRef<HTMLSpanElement>(null);
  const {
    setNodeRef,
    setActivatorNodeRef,
    listeners,
    transform,
    transition,
    isDragging,
    isSorting,
  } = useSortable({ id: rowId });

  useLayoutEffect(() => {
    setNodeRef(handleRef.current?.closest("tr") ?? null);
    return () => setNodeRef(null);
  }, [setNodeRef]);

  const moved = isSorting ? CSS.Translate.toString(transform) : undefined;
  useLayoutEffect(() => {
    const row = handleRef.current?.closest("tr");
    if (!row || !isSorting) return;
    row.style.transform = moved ?? "";
    row.style.transition = transition ?? "";
    row.style.zIndex = isDragging ? "10" : "";
    return () => {
      row.style.transform = "";
      row.style.transition = "";
      row.style.zIndex = "";
    };
  }, [isSorting, moved, transition, isDragging]);

  return (
    <span
      ref={(node) => {
        handleRef.current = node;
        setActivatorNodeRef(node);
      }}
      {...listeners}
      data-drag-handle
      aria-hidden
      onMouseDown={keepFromCell}
      onClick={keepFromCell}
      className={cn(
        "hidden size-5 shrink-0 touch-none place-items-center rounded-sm text-ink-faint motion-ink fine:grid",
        "cursor-grab hover:text-ink active:cursor-grabbing"
      )}
    >
      <GripVertical size={14} />
    </span>
  );
}

const renderDragHandle = (rowId: number) => <RowDragHandle rowId={rowId} />;

/**
 * Lets the rows of the grid inside it be dragged into a new order while the
 * table lists them by their place. It stays mounted when they cannot be, so
 * sorting by another column never remounts the grid.
 */
export function RowReorder<TData extends RowData>({
  children,
}: {
  children: ReactNode;
}) {
  const { reorder, topLevelRows } = useDataTableConfig<TData>();
  const onMove = reorder?.onMove;
  const sensors = useDragSensors();
  const id = useId();
  const items = useMemo(
    () => topLevelRows.flatMap((row) => rowIdOf(row.original) ?? []),
    [topLevelRows]
  );

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!onMove || !over || active.id === over.id) return;
    void onMove(Number(active.id), Number(over.id));
  };

  return (
    <DndContext
      id={id}
      sensors={sensors}
      collisionDetection={closestCenter}
      modifiers={[vertically]}
      onDragEnd={onDragEnd}
    >
      <SortableContext items={items} strategy={verticalListSortingStrategy}>
        <RowDragHandleContext value={onMove ? renderDragHandle : null}>
          {children}
        </RowDragHandleContext>
      </SortableContext>
    </DndContext>
  );
}
