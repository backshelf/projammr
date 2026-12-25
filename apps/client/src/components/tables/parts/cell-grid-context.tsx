"use client";

import type { RowData } from "@tanstack/react-table";
import { createContext, type ReactNode, use } from "react";

import type { useCellGrid } from "../use-cell-grid";

export type CellGridConfigValue<TData extends RowData> = ReturnType<
  typeof useCellGrid<TData>
>["config"];

export type CellGridStateValue = ReturnType<typeof useCellGrid>["state"];

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- erased row type for context storage
type AnyCellGridConfigValue = CellGridConfigValue<any>;

const CellGridConfigContext = createContext<AnyCellGridConfigValue | null>(
  null
);
const CellGridStateContext = createContext<CellGridStateValue | null>(null);

/**
 * Provides the desktop cell grid's split config and volatile state contexts
 * inside the lazy `GridTable` boundary.
 */
export function CellGridProvider<TData extends RowData>({
  config,
  state,
  children,
}: {
  config: CellGridConfigValue<TData>;
  state: CellGridStateValue;
  children: ReactNode;
}): ReactNode {
  return (
    <CellGridConfigContext value={config as AnyCellGridConfigValue}>
      <CellGridStateContext value={state}>{children}</CellGridStateContext>
    </CellGridConfigContext>
  );
}

export function useCellGridConfig<
  TData extends RowData,
>(): CellGridConfigValue<TData> {
  const config = use(CellGridConfigContext);
  if (config === null) {
    throw new Error("`useCellGridConfig` must be used within a `GridTable`.");
  }
  return config as CellGridConfigValue<TData>;
}

export function useCellGridState(): CellGridStateValue {
  const state = use(CellGridStateContext);
  if (state === null) {
    throw new Error("`useCellGridState` must be used within a `GridTable`.");
  }
  return state;
}
