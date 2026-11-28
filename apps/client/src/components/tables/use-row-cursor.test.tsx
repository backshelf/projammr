import {
  CommandRegistry,
  useCommands,
  useKeymapState,
} from "@/components/commands/provider";
import { TABLE_COMMANDS } from "@/components/commands/tables";
import type { ActionContext } from "@/components/commands/types";
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, mock } from "bun:test";
import type { FocusEvent, ReactNode } from "react";

import type { RowActionsConfig, RowActionsTarget } from "./RowActions";
import { useRowCursor } from "./use-row-cursor";

type Item = { id: number };
type Options = Parameters<typeof useRowCursor<Item>>[0];

const STUB_CONTEXT = {} as ActionContext;

const resetCellSelection = mock();
const push = mock();
const setPeekId = mock();
const toggleSelected = mock();
const toggleAllRowsSelected = mock();
const setMenuRequest = mock();

function fakeRow(id: string, entityId: number, canSelect = true) {
  return {
    id,
    original: { id: entityId },
    getCanSelect: () => canSelect,
    toggleSelected,
  };
}

const ROWS = [fakeRow("0", 10), fakeRow("1", 11), fakeRow("2", 12)];
const DEFAULT_GRID_REF = { current: null };
const DEFAULT_SCROLL_TO_INDEX = { current: null };
const DEFAULT_OPEN_CELL = { current: null };

function options(overrides: Partial<Options> = {}): Options {
  const rows = overrides.rows ?? (ROWS as unknown as Options["rows"]);
  return {
    table: {
      resetCellSelection,
      toggleAllRowsSelected,
      getRowModel: () => ({ rows }),
    } as unknown as Options["table"],
    rows,
    gridRef: DEFAULT_GRID_REF,
    alwaysOn: false,
    showCards: false,
    peek: {
      toPeekRow: () => {
        throw new Error("unused");
      },
      href: (row) => `/tracks/${row.id}`,
      titleField: "title",
    },
    enableSelection: true,
    hasFocusedCell: false,
    setPeekId,
    router: { push },
    ensureLoaded: mock(async () => false),
    hasMore: false,
    scrollToIndex: DEFAULT_SCROLL_TO_INDEX,
    rowActionsFor: () => null,
    setMenuRequest,
    searchInput: null,
    cellOpenable: () => false,
    openCell: DEFAULT_OPEN_CELL,
    ...overrides,
  };
}

function useHarness(overrides: Partial<Options> = {}) {
  const cursor = useRowCursor(options(overrides));
  const commands = useCommands();
  const keymap = useKeymapState();
  return { ...cursor, commands, keymap };
}

function wrapper({ children }: { children: ReactNode }) {
  return (
    <CommandRegistry commands={TABLE_COMMANDS} context={STUB_CONTEXT}>
      {children}
    </CommandRegistry>
  );
}

function setupScope(overrides: Partial<Options> = {}) {
  const hook = renderHook(
    (props: Partial<Options> = overrides) => useHarness(props),
    { wrapper }
  );

  const combos = () =>
    hook.result.current.commands
      .filter((command) => command.available)
      .flatMap((command) => command.keys);
  const press = (combo: string) =>
    act(() => {
      const [key = combo, ...modifiers] = combo.split("+").reverse();
      window.dispatchEvent(
        new KeyboardEvent("keydown", {
          key,
          ctrlKey: modifiers.includes("mod"),
          shiftKey: modifiers.includes("shift"),
        })
      );
    });
  const inTableScope = () => hook.result.current.keymap.scope.includes("table");

  return { ...hook, combos, press, inTableScope };
}

function setup(overrides: Partial<Options> = {}) {
  const hook = setupScope(overrides);
  act(() => hook.result.current.gridHandlers.onPointerEnter());
  return hook;
}

function rowsOfLength(length: number) {
  return Array.from({ length }, (_, i) => fakeRow(String(i), 10 + i));
}

function asRows(rows: ReturnType<typeof rowsOfLength>) {
  return rows as unknown as Options["rows"];
}

beforeEach(() => {
  for (const fn of [
    resetCellSelection,
    push,
    setPeekId,
    toggleSelected,
    toggleAllRowsSelected,
    setMenuRequest,
  ]) {
    fn.mockClear();
  }
});

describe("useRowCursor bindings", () => {
  it("steps with j/k/Home/End and executes Enter, o, x, mod+a, and Escape", () => {
    const { result, press } = setup();
    press("mod+a");
    expect(toggleAllRowsSelected).toHaveBeenCalledWith(true);

    press("j");
    expect(result.current.cursorRowId).toBe("0");
    press("x");
    expect(toggleSelected).toHaveBeenCalledTimes(1);

    press("j");
    press("o");
    expect(setPeekId).toHaveBeenCalledWith(11);

    press("End");
    expect(result.current.cursorRowId).toBe("2");
    press("Enter");
    expect(push).toHaveBeenCalledWith("/tracks/12");

    press("Home");
    expect(result.current.cursorRowId).toBe("0");
    press("Escape");
    expect(result.current.cursorRowId).toBeNull();
    expect(resetCellSelection).toHaveBeenCalledWith(true);
  });

  it("gates bindings on cursor presence, peek, selection capability, and row removal", () => {
    const { rerender, press, combos, unmount } = setup();
    expect(combos()).toEqual(["j", "k", "Home", "End", "mod+a"]);

    press("j");
    expect(combos()).toEqual(
      expect.arrayContaining(["Enter", "o", "x", "Escape"])
    );

    rerender({ rows: [ROWS[1]] as unknown as Options["rows"] });
    expect(combos()).toEqual(["j", "k", "Home", "End", "mod+a", "Escape"]);
    unmount();

    const noPeekOrSelect = setup({ peek: undefined, enableSelection: false });
    noPeekOrSelect.press("j");
    expect(noPeekOrSelect.combos()).not.toContain("Enter");
    expect(noPeekOrSelect.combos()).not.toContain("o");
    expect(noPeekOrSelect.combos()).not.toContain("x");
    expect(noPeekOrSelect.combos()).not.toContain("mod+a");
    noPeekOrSelect.unmount();

    const unselectable = setup({
      rows: [fakeRow("0", 10, false)] as unknown as Options["rows"],
    });
    unselectable.press("j");
    expect(unselectable.combos()).not.toContain("x");
    unselectable.unmount();

    type Menu = RowActionsConfig & { target: RowActionsTarget };
    const multiRename = setup({
      rowActionsFor: () =>
        ({
          onRename: mock(),
          target: { count: 2, label: "tracks" },
        }) as Menu,
    });
    multiRename.press("j");
    expect(multiRename.combos()).not.toContain("r");
  });

  it("moves to the last loaded row on End without triggering loadMore", () => {
    const ensureLoaded = mock(async () => true);
    const { result, press } = setup({ hasMore: true, ensureLoaded });
    press("End");
    expect(result.current.cursorRowId).toBe("2");
    expect(ensureLoaded).not.toHaveBeenCalled();
  });
});

describe("useRowCursor scope", () => {
  it("claims scope from mount only with alwaysOn, and tracks pointer enter/leave", () => {
    const always = setupScope({ alwaysOn: true });
    expect(always.inTableScope()).toBe(true);
    always.unmount();

    const hover = setupScope({ alwaysOn: false });
    expect(hover.inTableScope()).toBe(false);
    act(() => hover.result.current.gridHandlers.onPointerEnter());
    expect(hover.inTableScope()).toBe(true);
    act(() => hover.result.current.gridHandlers.onPointerLeave());
    expect(hover.inTableScope()).toBe(false);
  });

  it("keeps scope while focus stays inside the grid or pointer remains inside", () => {
    const { result, inTableScope } = setupScope();
    const grid = document.createElement("div");
    const inside = document.createElement("button");
    const outside = document.createElement("button");
    grid.append(inside);

    const blurTo = (relatedTarget: HTMLElement | null) =>
      ({
        currentTarget: grid,
        relatedTarget,
      }) as unknown as FocusEvent<HTMLDivElement>;

    act(() => result.current.gridHandlers.onFocus());
    expect(inTableScope()).toBe(true);

    act(() => result.current.gridHandlers.onBlur(blurTo(inside)));
    expect(inTableScope()).toBe(true);

    act(() => result.current.gridHandlers.onBlur(blurTo(outside)));
    expect(inTableScope()).toBe(false);

    act(() => {
      result.current.gridHandlers.onPointerEnter();
      result.current.gridHandlers.onFocus();
      result.current.gridHandlers.onBlur(blurTo(null));
    });
    expect(inTableScope()).toBe(true);
  });

  it("claims no scope on the phone card tier", () => {
    const { result, inTableScope } = setupScope({
      alwaysOn: true,
      showCards: true,
    });
    act(() => result.current.gridHandlers.onPointerEnter());
    expect(inTableScope()).toBe(false);
  });
});

describe("useRowCursor scrolling", () => {
  function setupWithStubbedFrame(overrides: Partial<Options> = {}) {
    const rafCallbacks: FrameRequestCallback[] = [];
    const originalRaf = globalThis.requestAnimationFrame;
    globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => {
      rafCallbacks.push(cb);
      return 0;
    }) as typeof requestAnimationFrame;

    const grid = document.createElement("div");
    const cursorRow = document.createElement("div");
    cursorRow.setAttribute("data-cursor", "");
    const scrollIntoView = mock();
    cursorRow.scrollIntoView = scrollIntoView;
    grid.append(cursorRow);

    const rest = setup({ gridRef: { current: grid }, ...overrides });
    const flushFrame = () => act(() => rafCallbacks.shift()!(0));
    const restore = () => {
      globalThis.requestAnimationFrame = originalRaf;
    };

    return { ...rest, scrollIntoView, rafCallbacks, flushFrame, restore };
  }

  it("scrolls the virtualiser to the row index before scrolling the DOM row into view on the next frame", () => {
    const scrollToIndex = mock();
    const { press, scrollIntoView, flushFrame, restore } =
      setupWithStubbedFrame({ scrollToIndex: { current: scrollToIndex } });
    try {
      press("j");
      flushFrame();
      scrollToIndex.mockClear();
      scrollIntoView.mockClear();

      press("j");
      expect(scrollToIndex).toHaveBeenCalledWith(1);
      expect(scrollIntoView).not.toHaveBeenCalled();

      flushFrame();
      expect(scrollIntoView).toHaveBeenCalledWith({ block: "nearest" });
    } finally {
      restore();
    }
  });

  it("offsets scrollToIndex by expanded sub-rows in the full row model", () => {
    const scrollToIndex = mock();
    const model = [ROWS[0]!, fakeRow("0.0", 100), ROWS[1]!, ROWS[2]!];
    const { press, flushFrame, restore } = setupWithStubbedFrame({
      scrollToIndex: { current: scrollToIndex },
      table: {
        resetCellSelection,
        getRowModel: () => ({ rows: model }),
      } as unknown as Options["table"],
    });
    try {
      press("j");
      flushFrame();
      scrollToIndex.mockClear();

      press("j");
      expect(scrollToIndex).toHaveBeenCalledWith(2);
    } finally {
      restore();
    }
  });
});

describe("useRowCursor loading past the window & counts", () => {
  it("loads the next page at the last row, lands the cursor on it, and scrolls there", async () => {
    const extended = [...ROWS, fakeRow("3", 13)];
    const scrollToIndex = mock();
    const scrollToIndexRef = { current: scrollToIndex };
    let rerenderWithExtended = () => {};
    const ensureLoaded = mock(async (index: number) => {
      expect(index).toBe(3);
      rerenderWithExtended();
      return true;
    });

    const originalRaf = globalThis.requestAnimationFrame;
    const rafCallbacks: FrameRequestCallback[] = [];
    globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => {
      rafCallbacks.push(cb);
      return 0;
    }) as typeof requestAnimationFrame;

    try {
      const hook = renderHook(
        (props: Partial<Options> = {}) =>
          useHarness({
            hasMore: true,
            scrollToIndex: scrollToIndexRef,
            ensureLoaded,
            ...props,
          }),
        { wrapper }
      );
      act(() => hook.result.current.gridHandlers.onPointerEnter());
      rerenderWithExtended = () =>
        hook.rerender({ rows: extended as unknown as Options["rows"] });

      const press = (combo: string) =>
        act(() => {
          window.dispatchEvent(new KeyboardEvent("keydown", { key: combo }));
        });

      press("j");
      press("j");
      press("j");
      rafCallbacks.length = 0;

      await act(async () => {
        press("j");
        await new Promise((resolve) => setTimeout(resolve, 0));
      });

      expect(ensureLoaded).toHaveBeenCalledWith(3);
      expect(hook.result.current.cursorRowId).toBe("3");
      expect(scrollToIndex).toHaveBeenCalledWith(3);
      expect(rafCallbacks).toHaveLength(1);
    } finally {
      globalThis.requestAnimationFrame = originalRaf;
    }
  });

  it("clears a stale pending index on a failed load so later unrelated row growth cannot yank the cursor", async () => {
    const extended = [...ROWS, fakeRow("3", 13)];
    let calls = 0;
    const ensureLoaded = mock(async () => {
      calls += 1;
      return calls === 1;
    });

    const hook = renderHook(
      (props: Partial<Options> = {}) =>
        useHarness({ hasMore: true, ensureLoaded, ...props }),
      { wrapper }
    );
    act(() => hook.result.current.gridHandlers.onPointerEnter());
    const press = (combo: string) =>
      act(() => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: combo }));
      });

    press("j");
    press("j");
    press("j");

    await act(async () => {
      press("j");
      await Promise.resolve();
    });
    await act(async () => {
      press("j");
      await Promise.resolve();
    });
    expect(ensureLoaded).toHaveBeenCalledTimes(2);

    hook.rerender({ rows: extended as unknown as Options["rows"] });
    expect(hook.result.current.cursorRowId).toBe("2");
  });

  it("supports counted jumps (5j/2k), loading past the window and clamping if rows run out", async () => {
    const local = setup({ rows: asRows(rowsOfLength(10)) });
    local.press("5");
    local.press("j");
    expect(local.result.current.cursorRowId).toBe("4");
    local.press("2");
    local.press("k");
    expect(local.result.current.cursorRowId).toBe("2");
    local.unmount();

    const setupLoading = (loaded: boolean, grownTo: number) => {
      const grown = asRows(rowsOfLength(grownTo));
      let rerenderGrown = () => {};
      const ensureLoaded = mock(async () => {
        rerenderGrown();
        return loaded;
      });
      const hook = renderHook(
        (props: Partial<Options> = {}) =>
          useHarness({
            rows: asRows(rowsOfLength(3)),
            hasMore: true,
            ensureLoaded,
            ...props,
          }),
        { wrapper }
      );
      act(() => hook.result.current.gridHandlers.onPointerEnter());
      rerenderGrown = () => hook.rerender({ rows: grown });
      const press = (combo: string) =>
        act(() => {
          window.dispatchEvent(new KeyboardEvent("keydown", { key: combo }));
        });
      return { ...hook, ensureLoaded, press };
    };

    const enough = setupLoading(true, 8);
    enough.press("End");
    enough.press("3");
    await act(async () => {
      enough.press("j");
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(enough.ensureLoaded).toHaveBeenCalledWith(5);
    expect(enough.result.current.cursorRowId).toBe("5");
    enough.unmount();

    const short = setupLoading(false, 5);
    short.press("End");
    short.press("9");
    await act(async () => {
      short.press("j");
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(short.result.current.cursorRowId).toBe("4");
  });
});
