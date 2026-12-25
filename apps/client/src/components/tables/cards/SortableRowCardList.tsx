"use client";

import { useDragSensors } from "@/lib/drag-sensors";
import {
  closestCenter,
  DndContext,
  type DragEndEvent,
  DragOverlay,
  type DragStartEvent,
  KeyboardSensor,
  useSensor,
} from "@dnd-kit/core";
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useCallback, useState } from "react";

import { RowCard } from "./RowCard";
import type { RowCardModel } from "./row-card-model";

function SortableRowCard({
  row,
  entityLabel,
  index,
  count,
  pending,
  onMoveUp,
  onMoveDown,
}: {
  row: RowCardModel;
  entityLabel: string;
  index: number;
  count: number;
  pending: boolean;
  onMoveUp: () => void;
  onMoveDown: () => void;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: row.id, disabled: pending });

  return (
    <RowCard
      cardRef={setNodeRef}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
      }}
      isDragging={isDragging}
      row={row}
      entityLabel={entityLabel}
      dragHandle={{ attributes, listeners }}
      reorder={{ index, count, pending, onMoveUp, onMoveDown }}
    />
  );
}

/**
 * Drag-and-drop reorder surface for `RowCardList`, split behind `next/dynamic`
 * so read-only card lists do not bundle `@dnd-kit/*`. The table shows a move
 * in `rows` at once; this only locks the rows until it is saved.
 */
export function SortableRowCardList({
  rows,
  entityLabel,
  onMove,
}: {
  rows: RowCardModel[];
  entityLabel: string;
  /** Moves a row to where the row `overId` stands. */
  onMove: (rowId: number, overId: number) => Promise<boolean>;
}) {
  const [reorderPending, setReorderPending] = useState(false);
  const [activeDragId, setActiveDragId] = useState<number | null>(null);
  const activeDragRow =
    activeDragId == null
      ? null
      : (rows.find((r) => r.id === activeDragId) ?? null);

  const keyboardSensor = useSensor(KeyboardSensor, {
    coordinateGetter: sortableKeyboardCoordinates,
  });
  const sensors = useDragSensors(keyboardSensor);

  const handleDragStart = useCallback((event: DragStartEvent) => {
    setActiveDragId(Number(event.active.id));
  }, []);

  const moveRow = useCallback(
    async (oldIndex: number, newIndex: number) => {
      if (reorderPending) return;
      const movedRow = rows[oldIndex];
      const overRow = rows[newIndex];
      if (!movedRow || !overRow || movedRow === overRow) return;

      setReorderPending(true);
      try {
        await onMove(movedRow.id, overRow.id);
      } finally {
        setReorderPending(false);
      }
    },
    [onMove, reorderPending, rows]
  );

  const handleDragEnd = useCallback(
    async (event: DragEndEvent) => {
      setActiveDragId(null);
      const { active, over } = event;
      if (!over || active.id === over.id) return;
      const oldIndex = rows.findIndex((r) => r.id === Number(active.id));
      const newIndex = rows.findIndex((r) => r.id === Number(over.id));
      await moveRow(oldIndex, newIndex);
    },
    [moveRow, rows]
  );

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragStart={handleDragStart}
      onDragEnd={(e) => void handleDragEnd(e)}
      onDragCancel={() => setActiveDragId(null)}
    >
      <SortableContext
        items={rows.map((r) => r.id)}
        strategy={verticalListSortingStrategy}
      >
        <div role="list">
          {rows.map((row, index) => (
            <SortableRowCard
              key={row.id}
              row={row}
              entityLabel={entityLabel}
              index={index}
              count={rows.length}
              pending={reorderPending}
              onMoveUp={() => void moveRow(index, index - 1)}
              onMoveDown={() => void moveRow(index, index + 1)}
            />
          ))}
        </div>
      </SortableContext>
      <DragOverlay>
        {activeDragRow ? (
          <div className="rounded-md border border-rule bg-paper shadow-overlay">
            <RowCard row={activeDragRow} entityLabel={entityLabel} />
          </div>
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}
