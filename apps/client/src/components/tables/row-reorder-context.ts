"use client";

import { createContext, type ReactNode, use } from "react";

/**
 * Draws the drag handle of the row `rowId`, or null where rows cannot be
 * dragged. It arrives through context so the columns never import
 * `@dnd-kit/*`, which only a grid that can be reordered loads.
 */
type RenderRowDragHandle = (rowId: number) => ReactNode;

export const RowDragHandleContext = createContext<RenderRowDragHandle | null>(
  null
);

/** The drag handle for a row's place column, or null where it has none. */
export function useRowDragHandle(rowId: number): ReactNode {
  return use(RowDragHandleContext)?.(rowId) ?? null;
}
