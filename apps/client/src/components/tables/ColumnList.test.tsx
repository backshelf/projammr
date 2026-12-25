import { act, cleanup, render } from "@testing-library/react";
import type { DragEndEvent } from "@dnd-kit/core";
import { afterEach, describe, expect, it, mock } from "bun:test";
import type { ReactNode } from "react";

const core = await import("@dnd-kit/core");
const dragEnds: ((event: DragEndEvent) => void)[] = [];
mock.module("@dnd-kit/core", () => ({
  ...core,
  DndContext: ({
    children,
    onDragEnd,
  }: {
    children: ReactNode;
    onDragEnd: (event: DragEndEvent) => void;
  }) => {
    dragEnds.push(onDragEnd);
    return children;
  },
}));

const { ColumnList } = await import("./ColumnList");

const column = (id: string, group?: string) => ({
  id,
  label: id,
  group,
  isVisible: true,
  toggleVisibility: () => {},
});
const drop = (active: string, over: string | null) =>
  ({
    active: { id: active },
    over: over === null ? null : { id: over },
  }) as unknown as DragEndEvent;

afterEach(() => {
  cleanup();
  dragEnds.length = 0;
});

describe("ColumnList", () => {
  it("moves a dragged column by as many places as it was dropped away, within its own section", () => {
    const onMove = mock();
    render(
      <ColumnList
        columns={[
          column("title"),
          column("status"),
          column("bpm"),
          column("mood", "Fields"),
          column("venue", "Fields"),
        ]}
        onMove={onMove}
      />
    );
    const [own, fields] = dragEnds;
    act(() => own!(drop("bpm", "title")));
    expect(onMove).toHaveBeenLastCalledWith("bpm", -2);
    act(() => fields!(drop("mood", "venue")));
    expect(onMove).toHaveBeenLastCalledWith("mood", 1);
    act(() => own!(drop("title", "title")));
    act(() => own!(drop("title", null)));
    expect(onMove).toHaveBeenCalledTimes(2);
  });
});
