import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";

import { useTableSelection } from "./use-table-selection";

type Row = { id: number; title: string };

const PAGE_A: Row[] = [
  { id: 1, title: "Alpha" },
  { id: 2, title: "Beta" },
];

const PAGE_B: Row[] = [
  { id: 3, title: "Gamma" },
  { id: 4, title: "Delta" },
];

type HookProps = {
  data?: Row[];
  rowCount?: number;
  globalFilter?: string;
  columnFilters?: Record<string, string>;
  scopeParams?: Record<string, string>;
  selectAllMatchingAllowed?: boolean;
};

function renderSelection(initial: HookProps = {}) {
  return renderHook(
    ({
      data = PAGE_A,
      rowCount = 50,
      globalFilter = "",
      columnFilters = {},
      scopeParams,
      selectAllMatchingAllowed = true,
    }: HookProps) =>
      useTableSelection({
        canEdit: true,
        enableSelection: true,
        data,
        rowCount,
        serverDriven: true,
        selectAllMatchingAllowed,
        scopeParams,
        globalFilter,
        columnFilters,
        isPhone: false,
      }),
    { initialProps: initial }
  );
}

afterEach(cleanup);

describe("useTableSelection", () => {
  it("resets selectAllMatching and clears selection when columnFilters change", () => {
    const { result, rerender } = renderSelection({
      columnFilters: { status: "1" },
      rowCount: 20,
    });

    act(() => {
      result.current.onRowSelectionChange({ "1": true, "2": true });
    });
    expect(result.current.canSelectAllMatching).toBe(true);

    act(() => {
      result.current.setSelectAllMatching(true);
    });
    expect(result.current.selectAllMatching).toBe(true);
    expect(result.current.bulkSelection).toEqual({
      all: true,
      status: "1",
    });

    // Broadening or switching the filter must reset selectAllMatching so bulk
    // actions never escalate to the new filter scope.
    rerender({
      data: PAGE_B,
      rowCount: 100,
      columnFilters: { status: "2" },
    });

    expect(result.current.selectAllMatching).toBe(false);
    expect(result.current.selectedIds).toEqual([]);
    expect(result.current.bulkSelection).toEqual({ ids: [] });
  });

  it("resets selectAllMatching when globalFilter is cleared or changed", () => {
    const { result, rerender } = renderSelection({
      globalFilter: "ambient",
      rowCount: 15,
    });

    act(() => {
      result.current.onRowSelectionChange({ "1": true, "2": true });
      result.current.setSelectAllMatching(true);
    });
    expect(result.current.bulkSelection).toEqual({
      all: true,
      q: "ambient",
    });

    // Clearing the search query must NOT keep { all: true } over the entire project.
    rerender({
      data: PAGE_A,
      rowCount: 250,
      globalFilter: "",
    });

    expect(result.current.selectAllMatching).toBe(false);
    expect(result.current.selectedIds).toEqual([]);
    expect(result.current.bulkSelection).toEqual({ ids: [] });
  });

  it("resets selectAllMatching when scopeParams change", () => {
    const { result, rerender } = renderSelection({
      scopeParams: { archived: "only" },
      rowCount: 12,
    });

    act(() => {
      result.current.onRowSelectionChange({ "1": true, "2": true });
      result.current.setSelectAllMatching(true);
    });
    expect(result.current.bulkSelection).toEqual({
      all: true,
      archived: "only",
    });

    rerender({
      data: PAGE_B,
      rowCount: 200,
      scopeParams: { archived: "include" },
    });

    expect(result.current.selectAllMatching).toBe(false);
    expect(result.current.selectedIds).toEqual([]);
    expect(result.current.bulkSelection).toEqual({ ids: [] });
  });

  it("preserves selectAllMatching when loading more rows under the same filter and scope", () => {
    const { result, rerender } = renderSelection({
      columnFilters: { status: "1" },
      scopeParams: { collectionId: "7" },
      data: PAGE_A,
      rowCount: 20,
    });

    act(() => {
      result.current.onRowSelectionChange({ "1": true, "2": true });
      result.current.setSelectAllMatching(true);
    });

    rerender({
      columnFilters: { status: "1" },
      scopeParams: { collectionId: "7" },
      data: [...PAGE_A, ...PAGE_B],
      rowCount: 20,
    });

    expect(result.current.selectAllMatching).toBe(true);
    expect(result.current.bulkSelection).toEqual({
      all: true,
      status: "1",
      collectionId: "7",
    });
  });
});
