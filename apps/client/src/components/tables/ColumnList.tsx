"use client";

import { useDragSensors } from "@/lib/drag-sensors";
import { ChevronDown, ChevronUp, GripVertical } from "@backshelf/icons";
import {
  closestCenter,
  DndContext,
  type DragEndEvent,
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
import { cn } from "@workspace/ui/lib/utils";

import type { ColumnControl } from "./toolbar-menus";

/**
 * `columns`, which list each group's together, as the runs the menu draws: the
 * ungrouped columns under no heading, then one run per group under its name.
 */
function columnSections(columns: readonly ColumnControl[]) {
  const sections: { group?: string; columns: ColumnControl[] }[] = [];
  for (const column of columns) {
    const last = sections.at(-1);
    if (last && last.group === column.group) last.columns.push(column);
    else sections.push({ group: column.group, columns: [column] });
  }
  return sections;
}

function ColumnRow({
  column,
  first,
  last,
  onMove,
}: {
  column: ColumnControl;
  first: boolean;
  last: boolean;
  onMove: (id: string, delta: number) => void;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: column.id });

  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn(
        "flex items-center gap-1 rounded px-1 py-0.5 hover:bg-ink/4",
        isDragging && "relative z-10 bg-paper shadow-float"
      )}
    >
      <button
        type="button"
        {...attributes}
        {...listeners}
        aria-label={`Drag ${column.label}`}
        className="shrink-0 cursor-grab touch-none text-ink-soft hover:text-ink active:cursor-grabbing"
      >
        <GripVertical size={14} />
      </button>
      <label className="flex min-w-0 flex-1 items-center gap-2 text-small">
        <input
          type="checkbox"
          checked={column.isVisible}
          onChange={(e) => column.toggleVisibility(e.target.checked)}
        />
        <span className="truncate">{column.label}</span>
      </label>
      <button
        type="button"
        aria-label={`Move ${column.label} up`}
        disabled={first}
        className="text-ink-soft hover:text-ink disabled:opacity-30"
        onClick={() => onMove(column.id, -1)}
      >
        <ChevronUp size={14} />
      </button>
      <button
        type="button"
        aria-label={`Move ${column.label} down`}
        disabled={last}
        className="text-ink-soft hover:text-ink disabled:opacity-30"
        onClick={() => onMove(column.id, 1)}
      >
        <ChevronDown size={14} />
      </button>
    </div>
  );
}

/**
 * The Columns menu's list: show or hide each column, and drag it, or use its
 * arrows, to move it among its own section. Loaded when the menu opens, which
 * keeps the drag library out of every table's first load.
 */
export function ColumnList({
  columns,
  onMove,
}: {
  columns: readonly ColumnControl[];
  onMove: (id: string, delta: number) => void;
}) {
  const sensors = useDragSensors(
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  return columnSections(columns).map((section) => {
    const ids = section.columns.map((column) => column.id);
    const onDragEnd = ({ active, over }: DragEndEvent) => {
      if (!over || active.id === over.id) return;
      const id = String(active.id);
      onMove(id, ids.indexOf(String(over.id)) - ids.indexOf(id));
    };
    return (
      <div
        key={section.group ?? ""}
        role="group"
        aria-label={section.group}
        className="space-y-0.5 not-first:mt-2 not-first:border-t not-first:border-rule not-first:pt-2"
      >
        {section.group && (
          <div className="px-1 pb-0.5 text-micro text-ink-soft">
            {section.group}
          </div>
        )}
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragEnd={onDragEnd}
        >
          <SortableContext items={ids} strategy={verticalListSortingStrategy}>
            {section.columns.map((column, index) => (
              <ColumnRow
                key={column.id}
                column={column}
                first={index === 0}
                last={index === section.columns.length - 1}
                onMove={onMove}
              />
            ))}
          </SortableContext>
        </DndContext>
      </div>
    );
  });
}
