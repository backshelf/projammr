import { describe, expect, it, mock } from "bun:test";
import { GRID_COMMANDS, type GridSurface } from "@/components/commands/grid";
import type {
  ActionContext,
  CommandContext,
} from "@/components/commands/types";

function makeSurface(overrides: Partial<GridSurface> = {}): GridSurface {
  return {
    move: mock(),
    extend: mock(),
    selectAll: mock(),
    copy: mock(),
    enter: mock(),
    ...overrides,
  };
}

function makeContext(surface: GridSurface): CommandContext<GridSurface> {
  return { count: 1, surface } as unknown as ActionContext &
    CommandContext<GridSurface>;
}

const byId = (id: string) => GRID_COMMANDS.find((c) => c.id === id)!;

describe("GRID_COMMANDS", () => {
  it("delegates movement, extension, select-all, and copy to the grid surface", () => {
    const surface = makeSurface();
    const ctx = makeContext(surface);

    for (const dir of ["up", "down", "left", "right"] as const) {
      byId(`grid-move-${dir}`).run(ctx);
      byId(`grid-extend-${dir}`).run(ctx);
    }
    byId("grid-select-all").run(ctx);
    byId("grid-copy").run(ctx);

    expect((surface.move as ReturnType<typeof mock>).mock.calls).toEqual([
      ["up"],
      ["down"],
      ["left"],
      ["right"],
    ]);
    expect((surface.extend as ReturnType<typeof mock>).mock.calls).toEqual([
      ["up"],
      ["down"],
      ["left"],
      ["right"],
    ]);
    expect(surface.selectAll).toHaveBeenCalledTimes(1);
    expect(surface.copy).toHaveBeenCalledTimes(1);
  });

  it("enables Enter only when the focused cell is editable, leaving read-only cells to the browser", () => {
    const edit = byId("grid-edit-cell");
    const readOnly = makeContext(makeSurface({ enter: null }));
    expect(edit.when!(readOnly)).toBe(false);
    expect(() => edit.run(readOnly)).not.toThrow();

    const enter = mock();
    const editable = makeContext(makeSurface({ enter }));
    expect(edit.when!(editable)).toBe(true);
    edit.run(editable);
    expect(enter).toHaveBeenCalledTimes(1);
  });
});
