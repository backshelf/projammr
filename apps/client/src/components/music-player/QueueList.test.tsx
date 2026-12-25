import { QUEUE_COMMANDS } from "@/components/commands/queue";
import { CommandRegistry } from "@/components/commands/provider";
import type { ActionContext } from "@/components/commands/types";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import {
  Sheet,
  SheetContent,
  SheetTitle,
} from "@workspace/ui/components/sheet";
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import { useMemo, useSyncExternalStore } from "react";

type Entry = {
  key: string;
  qIndex: number;
  track: { id: string; title: string };
};

const entry = (qIndex: number, title: string): Entry => ({
  key: `k${qIndex}`,
  qIndex,
  track: { id: `t${qIndex}`, title },
});

let entries: Entry[] = [];
const listeners = new Set<() => void>();
const setEntries = (next: Entry[]) => {
  entries = next;
  listeners.forEach((l) => l());
};

const jump = mock<(qIndex: number) => void>();
const remove = mock((qIndex: number) => {
  setEntries(entries.filter((e) => e.qIndex !== qIndex));
});
const move = mock((fromQIndex: number, toQIndex: number) => {
  const from = entries.findIndex((e) => e.qIndex === fromQIndex);
  const to = entries.findIndex((e) => e.qIndex === toQIndex);
  if (from < 0 || to < 0 || from === to) return;
  const next = entries.slice();
  const [moved] = next.splice(from, 1);
  if (moved) next.splice(to, 0, moved);
  setEntries(next);
});
const actions = { jump, remove, move };

function useEntries() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => entries
  );
}

function useActions() {
  return useMemo(() => actions, []);
}

mock.module("@/components/music-player/player-hooks", () => ({
  useUpcoming: useEntries,
  usePlayerActions: useActions,
}));
mock.module("@/components/music-player/types", () => ({
  artistLabel: () => "",
  trackLabel: (t: { title: string }) => t.title,
  versionLabel: () => "",
}));

const { default: QueueList } = await import("./QueueList");

function makeContext(): ActionContext {
  return {} as unknown as ActionContext;
}

function press(key: string) {
  act(() => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key }));
  });
}

/** Whether the row showing `text` carries the cursor. Asserted per row: a row
 *  leaving the list keeps its ring while it fades, so "the" cursor row is not
 *  unique mid-removal. */
const hasCursor = (container: HTMLElement, text: string) =>
  [...container.querySelectorAll("[data-cursor]")].some((row) =>
    row.textContent?.includes(text)
  );

function renderInRegistry() {
  return render(
    <CommandRegistry commands={QUEUE_COMMANDS} context={makeContext()}>
      <QueueList size="card" />
    </CommandRegistry>
  );
}

beforeEach(() => {
  entries = [entry(1, "one"), entry(2, "two"), entry(3, "three")];
  jump.mockClear();
  remove.mockClear();
  move.mockClear();
});

afterEach(cleanup);

describe("QueueList keys", () => {
  it("navigates with j/k, clamps at both ends, and jumps on Enter", () => {
    const { container } = renderInRegistry();
    expect(hasCursor(container, "one")).toBe(true);

    press("k");
    expect(hasCursor(container, "one")).toBe(true);

    press("j");
    expect(hasCursor(container, "two")).toBe(true);
    press("Enter");
    expect(jump).toHaveBeenCalledWith(2);

    press("j");
    press("j");
    press("j");
    expect(hasCursor(container, "three")).toBe(true);
    press("k");
    expect(hasCursor(container, "two")).toBe(true);
    expect(container.querySelectorAll("[data-cursor]")).toHaveLength(1);
  });

  it("removes on x, keeping the cursor on the replacement or new last entry, and no-ops when empty", () => {
    const { container, unmount } = renderInRegistry();
    press("j");
    press("x");
    expect(remove).toHaveBeenCalledWith(2);
    expect(hasCursor(container, "three")).toBe(true);

    press("x");
    expect(remove).toHaveBeenCalledWith(3);
    expect(hasCursor(container, "one")).toBe(true);

    unmount();
    entries = [];
    remove.mockClear();
    jump.mockClear();
    renderInRegistry();
    press("x");
    press("Enter");
    expect(remove).not.toHaveBeenCalled();
    expect(jump).not.toHaveBeenCalled();
  });
});

describe("QueueList inside a modal sheet", () => {
  it("still answers its keys above the sheet's own modal scope", () => {
    render(
      <CommandRegistry commands={QUEUE_COMMANDS} context={makeContext()}>
        <Sheet open>
          <SheetContent>
            <SheetTitle>Now playing</SheetTitle>
            <QueueList size="full" />
          </SheetContent>
        </Sheet>
      </CommandRegistry>
    );

    press("j");

    // The sheet portals its content out of the render container.
    expect(hasCursor(document.body, "two")).toBe(true);
  });
});

describe("QueueList without a command registry", () => {
  it("renders its rows with 24px card-mode drag grips and jumps on a click", () => {
    const { container, getByText } = render(<QueueList size="card" />);
    const grip = container.querySelector(
      '[role="button"][aria-roledescription="sortable"]'
    );
    expect(grip?.className).toContain("size-6");
    fireEvent.click(getByText("two"));
    expect(jump).toHaveBeenCalledWith(2);
  });
});

describe("QueueList accessible reordering", () => {
  it("names drag handles with track titles and wires Move up/down buttons with boundary disabling", () => {
    const { getByRole, getAllByRole } = render(<QueueList size="card" />);

    expect(getByRole("button", { name: "Drag to reorder one" })).toBeTruthy();
    expect(getByRole("button", { name: "Drag to reorder two" })).toBeTruthy();
    expect(getByRole("button", { name: "Drag to reorder three" })).toBeTruthy();

    expect(
      getByRole("button", { name: "Move one up" }).hasAttribute("disabled")
    ).toBe(true);
    expect(
      getByRole("button", { name: "Move one down" }).hasAttribute("disabled")
    ).toBe(false);
    expect(
      getByRole("button", { name: "Move three down" }).hasAttribute("disabled")
    ).toBe(true);

    // Move "two" up to index 0 -> calls move(2, 1) and shifts focus to Move two down.
    const moveTwoUp = getByRole("button", { name: "Move two up" });
    moveTwoUp.focus();
    fireEvent.click(moveTwoUp);

    expect(move).toHaveBeenCalledWith(2, 1);
    expect(
      getByRole("button", { name: "Move two up" }).hasAttribute("disabled")
    ).toBe(true);
    expect(document.activeElement).toBe(
      getByRole("button", { name: "Move two down" })
    );

    // Order is now two, one, three. Move "two" down -> mid-list, keeps focus on Move two down.
    fireEvent.click(getByRole("button", { name: "Move two down" }));
    expect(move).toHaveBeenCalledWith(2, 1);
    expect(document.activeElement).toBe(
      getByRole("button", { name: "Move two down" })
    );

    expect(
      getAllByRole("button", { name: /^Drag to reorder / }).map((el) =>
        el.getAttribute("aria-label")
      )
    ).toEqual([
      "Drag to reorder one",
      "Drag to reorder two",
      "Drag to reorder three",
    ]);
  });

  it("uses 44px touch targets and two-row mobile layout in full queue mode while keeping card mode single-row", () => {
    const { getByRole, unmount } = render(<QueueList size="full" />);
    const moveTwoUp = getByRole("button", { name: "Move two up" });
    const moveTwoDown = getByRole("button", { name: "Move two down" });
    const dragTwo = getByRole("button", { name: "Drag to reorder two" });
    const controls = moveTwoUp.closest(
      '[data-slot="reorder-controls"]'
    ) as HTMLElement;
    const row = controls.parentElement as HTMLElement;
    const removeButtons = row.querySelectorAll(
      'button[aria-label="Remove from queue"]'
    );

    expect(moveTwoUp.className).toContain("size-11");
    expect(moveTwoDown.className).toContain("size-11");
    expect(dragTwo.className).toContain("size-11");
    expect(removeButtons[0]?.className).toContain("size-11");

    // Mobile (< sm) uses a two-row grid with ReorderControls on row 2; sm+ returns to single-row flex.
    expect(row.className).toContain("grid");
    expect(row.className).toContain("grid-cols-[auto_minmax(0,1fr)_auto]");
    expect(row.className).toContain("sm:flex");
    expect(dragTwo.className).toContain("col-start-1");
    expect(dragTwo.className).toContain("row-start-1");
    expect(removeButtons[0]?.className).toContain("col-start-3");
    expect(removeButtons[0]?.className).toContain("row-start-1");
    expect(controls.className).toContain("row-start-2");
    expect(controls.className).toContain("col-start-2");
    expect(controls.className).toContain("coarse:gap-1");

    // Focus restoration continues to work across moves in full queue mode.
    moveTwoUp.focus();
    fireEvent.click(moveTwoUp);
    expect(move).toHaveBeenCalledWith(2, 1);
    expect(document.activeElement).toBe(
      getByRole("button", { name: "Move two down" })
    );

    unmount();

    // Card popover size stays single-row flex without two-row grid classes.
    const cardRender = render(<QueueList size="card" />);
    const cardControls = cardRender.container.querySelector(
      '[data-slot="reorder-controls"]'
    ) as HTMLElement;
    const cardRow = cardControls.parentElement as HTMLElement;
    expect(cardRow.className).toContain("flex");
    expect(cardRow.className).not.toContain("grid-cols-");
    expect(cardControls.className).not.toContain("row-start-2");
  });
});
