import { describe, expect, it, mock } from "bun:test";
import { BOARD_COMMANDS, type BoardSurface } from "@/components/commands/board";
import type {
  ActionContext,
  CommandContext,
} from "@/components/commands/types";

function makeSurface(overrides: Partial<BoardSurface> = {}): BoardSurface {
  return {
    moveFocus: mock(),
    open: mock(),
    moveCard: mock(),
    canMoveLeft: true,
    canMoveRight: true,
    ...overrides,
  };
}

function makeContext(
  surface: BoardSurface,
  count = 1
): CommandContext<BoardSurface> {
  return { count, surface } as unknown as ActionContext &
    CommandContext<BoardSurface>;
}

const byId = (id: string) => BOARD_COMMANDS.find((c) => c.id === id)!;

describe("BOARD_COMMANDS", () => {
  it("delegates arrow and vim navigation to moveFocus with counts on vertical moves", () => {
    const surface = makeSurface();

    byId("board-move-down").run(makeContext(surface, 3));
    byId("board-move-up").run(makeContext(surface, 2));
    byId("board-move-left").run(makeContext(surface));
    byId("board-move-right").run(makeContext(surface));

    expect((surface.moveFocus as ReturnType<typeof mock>).mock.calls).toEqual([
      ["down", 3],
      ["up", 2],
      ["left"],
      ["right"],
    ]);
  });

  it("enables peek and card moves only when the surface allows them", () => {
    const openCmd = byId("board-open-card");
    const leftCmd = byId("board-move-card-left");
    const rightCmd = byId("board-move-card-right");

    const disabled = makeContext(
      makeSurface({
        open: null,
        moveCard: null,
        canMoveLeft: false,
        canMoveRight: false,
      })
    );
    expect(openCmd.when!(disabled)).toBe(false);
    expect(leftCmd.when!(disabled)).toBe(false);
    expect(rightCmd.when!(disabled)).toBe(false);

    const surface = makeSurface({ canMoveLeft: false, canMoveRight: true });
    const ctx = makeContext(surface);
    expect(openCmd.when!(ctx)).toBe(true);
    expect(leftCmd.when!(ctx)).toBe(false);
    expect(rightCmd.when!(ctx)).toBe(true);

    openCmd.run(ctx);
    rightCmd.run(ctx);
    expect(surface.open).toHaveBeenCalledTimes(1);
    expect((surface.moveCard as ReturnType<typeof mock>).mock.calls).toEqual([
      [1],
    ]);
  });
});
