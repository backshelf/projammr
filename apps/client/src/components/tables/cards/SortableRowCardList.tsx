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
  arrayMove,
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
}: {
  row: RowCardModel;
  entityLabel: string;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: row.id });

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
    />
  );
}

/**
 * Drag-and-drop reorder surface for `RowCardList`, split behind `next/dynamic`
 * so read-only card lists do not bundle `@dnd-kit/*`.
 */
export function SortableRowCardList({
  rows,
  entityLabel,
  onMove,
}: {
  rows: RowCardModel[];
  entityLabel: string;
  onMove: (rowId: number, trackNumber: number) => Promise<boolean>;
}) {
  const [activeDragId, setActiveDragId] = useState<number | null>(null);
  const [optimisticRows, setOptimisticRows] = useState<{
    base: RowCardModel[];
    rows: RowCardModel[];
  } | null>(null);

  const reorderRows =
    optimisticRows?.base === rows ? optimisticRows.rows : rows;
  const activeDragRow =
    activeDragId == null
      ? null
      : (reorderRows.find((r) => r.id === activeDragId) ?? null);

  const keyboardSensor = useSensor(KeyboardSensor, {
    coordinateGetter: sortableKeyboardCoordinates,
  });
  const sensors = useDragSensors(keyboardSensor);

  const handleDragStart = useCallback((event: DragStartEvent) => {
    setActiveDragId(Number(event.active.id));
  }, []);

  const handleDragEnd = useCallback(
    async (event: DragEndEvent) => {
      setActiveDragId(null);
      const { active, over } = event;
      if (!over || active.id === over.id) return;
      const oldIndex = reorderRows.findIndex((r) => r.id === Number(active.id));
      const newIndex = reorderRows.findIndex((r) => r.id === Number(over.id));
      if (oldIndex < 0 || newIndex < 0 || oldIndex === newIndex) return;

      const targetTrackNumber =
        reorderRows[newIndex]?.trackNumber ?? newIndex + 1;
      const nextRows = arrayMove(reorderRows, oldIndex, newIndex).map(
        (r, i) => ({
          ...r,
          trackNumber: i + 1,
        })
      );
      setOptimisticRows({ base: rows, rows: nextRows });

      try {
        const ok = await onMove(Number(active.id), targetTrackNumber);
        if (!ok) setOptimisticRows(null);
      } catch {
        setOptimisticRows(null);
      }
    },
    [onMove, reorderRows, rows]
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
        items={reorderRows.map((r) => r.id)}
        strategy={verticalListSortingStrategy}
      >
        <div role="list">
          {reorderRows.map((row) => (
            <SortableRowCard key={row.id} row={row} entityLabel={entityLabel} />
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
