import { defineCommands, defineScope } from "@/components/commands/define";

export type BoardDirection = "up" | "down" | "left" | "right";

/**
 * What the desktop kanban board's push of the `board` scope attaches: roving
 * card focus across columns, peeking the focused card, and moving the focused
 * card to an adjacent valid status column.
 */
export type BoardSurface = {
  /** Moves focus between cards in a column (`up`/`down`) or across columns (`left`/`right`). */
  moveFocus: (direction: BoardDirection, count?: number) => void;
  /** Opens the focused card in the peek panel; `null` when no card is focused. */
  open: (() => void) | null;
  /** Moves the focused card to the previous (`-1`) or next (`1`) valid status column. */
  moveCard: ((delta: -1 | 1) => void) | null;
  /** Whether a valid status column exists to the left of the focused card. */
  canMoveLeft: boolean;
  /** Whether a valid status column exists to the right of the focused card. */
  canMoveRight: boolean;
};

export const BOARD_SCOPE = defineScope<BoardSurface>("board");

/** The desktop kanban board's navigation, peek, and status-move keys. */
export const BOARD_COMMANDS = defineCommands(BOARD_SCOPE, [
  {
    id: "board-move-down",
    label: "Next card",
    group: "Board",
    keys: ["ArrowDown", "j"],
    countable: true,
    allowRepeat: true,
    run: (ctx) => ctx.surface.moveFocus("down", ctx.count),
  },
  {
    id: "board-move-up",
    label: "Previous card",
    group: "Board",
    keys: ["ArrowUp", "k"],
    countable: true,
    allowRepeat: true,
    run: (ctx) => ctx.surface.moveFocus("up", ctx.count),
  },
  {
    id: "board-move-left",
    label: "Previous column",
    group: "Board",
    keys: ["ArrowLeft", "h"],
    allowRepeat: true,
    run: (ctx) => ctx.surface.moveFocus("left"),
  },
  {
    id: "board-move-right",
    label: "Next column",
    group: "Board",
    keys: ["ArrowRight", "l"],
    allowRepeat: true,
    run: (ctx) => ctx.surface.moveFocus("right"),
  },
  {
    id: "board-open-card",
    label: "Peek card",
    group: "Board",
    keys: ["Enter", "o"],
    when: (ctx) => ctx.surface.open !== null,
    run: (ctx) => ctx.surface.open?.(),
  },
  {
    id: "board-move-card-left",
    label: "Move card to previous status",
    group: "Board",
    keys: ["shift+ArrowLeft"],
    when: (ctx) => ctx.surface.canMoveLeft && ctx.surface.moveCard !== null,
    run: (ctx) => ctx.surface.moveCard?.(-1),
  },
  {
    id: "board-move-card-right",
    label: "Move card to next status",
    group: "Board",
    keys: ["shift+ArrowRight"],
    when: (ctx) => ctx.surface.canMoveRight && ctx.surface.moveCard !== null,
    run: (ctx) => ctx.surface.moveCard?.(1),
  },
]);
