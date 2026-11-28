import { describe, expect, it } from "bun:test";

import {
  cellInteraction,
  type CellEffect,
  type CellEvent,
  type CellRef,
  type CellState,
  type EntryMode,
} from "./cell-interaction";

const ENTRIES: EntryMode[] = ["editor", "self", "toggle", "none"];

const cell: CellRef = { rowKey: "r1", columnId: "title" };
const other: CellRef = { rowKey: "r2", columnId: "status" };

const idle: CellState = { editing: null };
const editing = (ref: CellRef): CellState => ({ editing: ref });
const none: CellEffect = { type: "none" };

const press = (
  entry: EntryMode,
  wasFocused: boolean,
  onControl: boolean,
  ref: CellRef = cell
): CellEvent => ({ type: "press", cell: ref, entry, wasFocused, onControl });
const doublePress = (entry: EntryMode, ref: CellRef = cell): CellEvent => ({
  type: "doublePress",
  cell: ref,
  entry,
});
const enter = (entry: EntryMode, ref: CellRef = cell): CellEvent => ({
  type: "enter",
  cell: ref,
  entry,
});
const type = (
  entry: EntryMode,
  char: string,
  ref: CellRef = cell
): CellEvent => ({ type: "type", cell: ref, entry, char });

function gestures(entry: EntryMode, ref: CellRef = cell): CellEvent[] {
  return [
    press(entry, false, false, ref),
    press(entry, false, true, ref),
    press(entry, true, false, ref),
    press(entry, true, true, ref),
    doublePress(entry, ref),
    enter(entry, ref),
    type(entry, "a", ref),
  ];
}

describe("cellInteraction", () => {
  it("opens editor cells only on already-focused press, doublePress, Enter, or a typed char", () => {
    expect(cellInteraction(idle, press("editor", false, false))).toStrictEqual({
      state: idle,
      effect: none,
    });
    for (const event of [
      press("editor", true, false),
      doublePress("editor"),
      enter("editor"),
    ]) {
      expect(cellInteraction(idle, event)).toStrictEqual({
        state: editing(cell),
        effect: { type: "openEditor", cell },
      });
    }
    expect(cellInteraction(idle, type("editor", "q"))).toStrictEqual({
      state: editing(cell),
      effect: { type: "openEditor", cell, seed: "q" },
    });
  });

  it("toggles toggle cells only on control press or Enter, ignoring padding, doublePress, and typing", () => {
    for (const event of [
      press("toggle", false, true),
      press("toggle", true, true),
      enter("toggle"),
    ]) {
      expect(cellInteraction(idle, event)).toStrictEqual({
        state: idle,
        effect: { type: "toggle", cell },
      });
    }
    for (const event of [
      press("toggle", true, false),
      doublePress("toggle"),
      type("toggle", "a"),
    ]) {
      expect(cellInteraction(idle, event)).toStrictEqual({
        state: idle,
        effect: none,
      });
    }
  });

  it("activates self cells only on Enter and ignores all gestures on none cells", () => {
    expect(cellInteraction(idle, enter("self"))).toStrictEqual({
      state: idle,
      effect: { type: "activateSelf", cell },
    });
    for (const event of [
      press("self", true, true),
      doublePress("self"),
      type("self", "a"),
      ...gestures("none"),
    ]) {
      expect(cellInteraction(idle, event)).toStrictEqual({
        state: idle,
        effect: none,
      });
    }
  });

  it("blocks every gesture on every cell while another cell is editing", () => {
    const state = editing(cell);
    for (const entry of ENTRIES) {
      for (const ref of [cell, other]) {
        for (const event of gestures(entry, ref)) {
          const result = cellInteraction(state, event);
          expect(result.state).toBe(state);
          expect(result.effect).toStrictEqual(none);
        }
      }
    }
  });

  it("releases editing on editEnd and preserves idle identity when already idle", () => {
    const ended = cellInteraction(editing(cell), { type: "editEnd" });
    expect(ended.state).toStrictEqual(idle);
    expect(
      cellInteraction(ended.state, enter("editor", other)).state
    ).toStrictEqual(editing(other));

    // Identity equality prevents spurious useReducer re-renders on blur.
    expect(cellInteraction(idle, { type: "editEnd" }).state).toBe(idle);
  });

  it("seeds astral characters, ignores multi-code-point/whitespace strings, and skips unseedable kinds", () => {
    expect(
      cellInteraction(idle, type("editor", "\u{1F3B5}")).effect
    ).toStrictEqual({ type: "openEditor", cell, seed: "\u{1F3B5}" });
    for (const char of [
      "ab",
      "\u{1F3B5}\u{1F3B5}",
      "e\u0301",
      " ",
      "\t",
      "\n",
      "",
    ]) {
      expect(cellInteraction(idle, type("editor", char))).toStrictEqual({
        state: idle,
        effect: none,
      });
    }
    expect(
      cellInteraction(idle, {
        type: "type",
        cell,
        entry: "editor",
        char: "q",
        seedable: false,
      })
    ).toStrictEqual({ state: idle, effect: none });
  });

  it("never sets editing unless the event is on an editor cell and emits openEditor", () => {
    const starts: CellState[] = [idle, editing(cell), editing(other)];
    const events: CellEvent[] = [
      { type: "editEnd" },
      ...ENTRIES.flatMap((entry) => [
        ...gestures(entry, cell),
        ...gestures(entry, other),
      ]),
    ];
    for (const start of starts) {
      for (const event of events) {
        const { state, effect } = cellInteraction(start, event);
        if (event.type === "editEnd") {
          expect(state.editing).toBeNull();
        } else if (state !== start) {
          expect(event.entry).toBe("editor");
          expect(state.editing).toStrictEqual(event.cell);
          expect(effect.type).toBe("openEditor");
        }
      }
    }
  });
});
