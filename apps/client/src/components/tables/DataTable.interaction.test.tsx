import type { MemberRole } from "@workspace/api/api";
import { stubGlobal, unstubAllGlobals } from "@workspace/test/globals";
import { createDataTableHelper } from "@workspace/ui/lib/table-config";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, mock } from "bun:test";
import { effectiveSettings } from "@/lib/settings/effective";
import { SettingsProvider } from "@/lib/settings/provider";
import {
  type DataTableConfigValue,
  useDataTableConfig,
} from "./data-table-context";
import {
  columns,
  DATA,
  DataTable,
  EDITABLE,
  TestDataTable,
  type TestDataTableProps,
  NAVIGABLE,
  press,
  pressHotkey,
  ProjectProvider,
  renderGrid,
  routerMock,
  type Row,
} from "./test-support";

// The panel is its own chunk; loaded up front so opening a row draws it at once.
mock.module("server-only", () => ({}));
await import("./PeekPanel");

describe("DataTable editing outlives its row", () => {
  const gridFor = (data: Row[], onCellSave: () => Promise<boolean>) => (
    <TestDataTable
      data={data}
      columns={columns}
      persistStateInUrl={false}
      editableCells={EDITABLE}
      onCellSave={onCellSave}
    />
  );

  it("still edits another cell after the editing row leaves the data", async () => {
    const onCellSave = mock(async () => true);
    const { container, rerender } = render(gridFor(DATA, onCellSave));
    const cell = (key: string) => {
      const element = container.querySelector<HTMLElement>(
        `[data-cell="${key}"]`
      );
      if (!element) throw new Error(`no cell ${key}`);
      return element;
    };

    press(cell("10::title"));
    press(cell("10::title"));
    expect(cell("10::title").querySelector("input")).not.toBeNull();

    await act(async () => {
      rerender(gridFor([DATA[1]!], onCellSave));
    });

    press(cell("11::title"));
    press(cell("11::title"));
    expect(cell("11::title").querySelector("input")).not.toBeNull();
  });
});

describe("the solid ground under what the grid pins", () => {
  type Watch = {
    target: Element;
    report: (top: number, rootTop: number) => void;
  };
  const watched: Watch[] = [];
  class FakeIntersectionObserver {
    constructor(private readonly callback: IntersectionObserverCallback) {}
    observe(target: Element) {
      watched.push({
        target,
        report: (top, rootTop) =>
          this.callback(
            [
              {
                boundingClientRect: { top },
                rootBounds: { top: rootTop },
              } as IntersectionObserverEntry,
            ],
            this as unknown as IntersectionObserver
          ),
      });
    }
    unobserve() {}
    disconnect() {}
  }

  it("is taken by the head only while the page scrolls beneath it", () => {
    watched.length = 0;
    stubGlobal("IntersectionObserver", FakeIntersectionObserver);
    try {
      const { container } = renderGrid("editor");
      const root = container.querySelector("[data-slot=data-table]")!;
      const toolbar = watched.find(
        ({ target }) => target.getAttribute("data-slot") === "table-toolbar"
      )!;

      toolbar.report(300, 1);
      expect(root.hasAttribute("data-head-pinned")).toBe(false);
      toolbar.report(0, 1);
      expect(root.hasAttribute("data-head-pinned")).toBe(true);
      toolbar.report(40, 1);
      expect(root.hasAttribute("data-head-pinned")).toBe(false);
    } finally {
      unstubAllGlobals();
    }
  });

  it("is taken by the title cells only once columns have gone beneath them", () => {
    const { container } = renderGrid("editor");
    const grid = container.querySelector('[role="grid"]')!.parentElement!;
    const body = [
      ...container.querySelectorAll<HTMLElement>("[data-slot=table-container]"),
    ].at(-1)!;
    expect(grid.hasAttribute("data-scrolled-columns")).toBe(false);

    body.scrollLeft = 40;
    fireEvent.scroll(body);
    expect(grid.hasAttribute("data-scrolled-columns")).toBe(true);

    body.scrollLeft = 0;
    fireEvent.scroll(body);
    expect(grid.hasAttribute("data-scrolled-columns")).toBe(false);
  });
});

describe("a title edited in its cell", () => {
  const { status, genre, mastered } = EDITABLE;
  const linked = [
    createDataTableHelper<Row>().accessor((row) => row.title, {
      id: "title",
      header: "Title",
      cell: (info) => <a href={`#${info.row.id}`}>{info.getValue()}</a>,
    }),
    ...columns.slice(1),
  ] as typeof columns;
  const titles = (role: MemberRole = "editor") => {
    const onCellSave = mock(async () => true);
    const view = renderGrid(role, undefined, {
      columns: linked,
      editableCells: { status, genre, mastered } as typeof EDITABLE,
      navigableColumns: NAVIGABLE,
      onCellSave,
      peek: {
        titleField: "title",
        href: (row) => `/track/${row.id}`,
      } as TestDataTableProps<Row>["peek"],
    });
    const editor = () => view.cell("10::title").querySelector("input");
    return { ...view, onCellSave, editor };
  };

  it("opens on Enter, F2 or a double click beside the link, and saves on Enter", async () => {
    const { cell, editor, onCellSave } = titles();
    fireEvent.doubleClick(cell("10::title"));
    expect(editor()!.value).toBe("One");
    await act(async () => {
      fireEvent.keyDown(editor()!, { key: "Escape" });
    });
    expect(editor()).toBeNull();

    act(() => cell("10::title").focus());
    fireEvent.keyDown(cell("10::title"), { key: "Enter" });
    await act(async () => {
      fireEvent.keyDown(editor()!, { key: "Escape" });
    });
    act(() => cell("10::title").focus());
    fireEvent.keyDown(cell("10::title"), { key: "F2" });
    fireEvent.change(editor()!, { target: { value: "One, renamed" } });
    await act(async () => {
      fireEvent.keyDown(editor()!, { key: "Enter" });
    });
    expect(onCellSave).toHaveBeenCalledWith(10, "title", "One, renamed");
    expect(cell("10::title").textContent).toBe("One, renamed");
  });

  it("stays a link: clicks and Enter on it, and typed letters, do not edit the title", () => {
    const { cell, editor } = titles();
    const link = cell("10::title").querySelector("a")!;
    press(link);
    press(link);
    fireEvent.doubleClick(link);
    expect(editor()).toBeNull();

    act(() => cell("10::title").focus());
    fireEvent.keyDown(cell("10::title"), { key: "q" });
    act(() => link.focus());
    fireEvent.keyDown(link, { key: "Enter" });
    expect(editor()).toBeNull();
  });

  it("is not offered to a viewer", () => {
    const { cell, editor } = titles("viewer");
    fireEvent.doubleClick(cell("10::title"));
    expect(editor()).toBeNull();
  });
});

describe("DataTable cell interaction", () => {
  it("selects a text cell on first click and opens the editor on the second", () => {
    const { cell } = renderGrid();

    press(cell("10::title"));
    expect(cell("10::title").querySelector("input")).toBeNull();
    expect(cell("10::title").hasAttribute("data-selected")).toBe(true);

    press(cell("10::title"));
    expect(cell("10::title").querySelector("input")).not.toBeNull();
  });

  it("opens the status menu on Enter and keeps the grid navigable after select dismissal", async () => {
    const { cell } = renderGrid();
    const control = cell("10::status").querySelector("[data-cell-control]");

    press(cell("10::status"));
    await act(async () => {
      fireEvent.keyDown(cell("10::status"), { key: "Enter" });
    });
    expect(control?.getAttribute("aria-expanded")).toBe("true");
    fireEvent.keyDown(cell("10::status"), { key: "ArrowDown" });
    expect(cell("11::status").hasAttribute("data-selected")).toBe(true);

    press(cell("10::genre"));
    press(cell("10::genre"));
    fireEvent.keyDown(document.body, { key: "Escape" });
    fireEvent.keyDown(cell("10::genre"), { key: "ArrowDown" });
    expect(cell("11::genre").hasAttribute("data-selected")).toBe(true);
  });

  it("gives a viewer a navigable, copyable grid that never edits", () => {
    const writeText = mock(() => Promise.resolve());
    stubGlobal("navigator", { clipboard: { writeText } });
    const { cell, onCellSave } = renderGrid("viewer");

    press(cell("10::title"));
    fireEvent.keyDown(cell("10::title"), { key: "ArrowDown" });
    expect(cell("11::title").hasAttribute("data-selected")).toBe(true);

    fireEvent.keyDown(cell("11::title"), { key: "c", metaKey: true });
    expect(writeText).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(cell("11::title"), { key: "Enter" });
    press(cell("11::title"));
    press(cell("11::title"));
    expect(cell("11::title").querySelector("input")).toBeNull();
    expect(onCellSave).not.toHaveBeenCalled();
  });

  it("navigates and copies a read-only identity column without opening an editor", () => {
    const writeText = mock(() => Promise.resolve());
    stubGlobal("navigator", { clipboard: { writeText } });
    const editable = Object.fromEntries(
      Object.entries(EDITABLE).filter(([id]) => id !== "title")
    );
    const onCellSave = mock(async () => true);
    const { container } = render(
      <TestDataTable
        data={DATA}
        columns={columns}
        persistStateInUrl={false}
        editableCells={editable}
        navigableColumns={NAVIGABLE}
        onCellSave={onCellSave}
      />
    );
    const cell = (key: string) =>
      container.querySelector<HTMLElement>(`[data-cell="${key}"]`)!;

    press(cell("10::title"));
    press(cell("10::title"));
    fireEvent.keyDown(cell("10::title"), { key: "Enter" });
    expect(cell("10::title").querySelector("input")).toBeNull();
    expect(onCellSave).not.toHaveBeenCalled();

    fireEvent.keyDown(cell("10::title"), { key: "c", metaKey: true });
    expect(writeText).toHaveBeenCalledWith("One");

    fireEvent.keyDown(cell("10::title"), { key: "ArrowRight" });
    expect(cell("10::status").hasAttribute("data-selected")).toBe(true);
    fireEvent.keyDown(cell("10::status"), { key: "ArrowLeft" });
    expect(cell("10::title").hasAttribute("data-selected")).toBe(true);
  });

  it("toggles a checkbox on the first click of its control", () => {
    const { cell, onCellSave } = renderGrid();
    const control = cell("10::mastered").querySelector<HTMLElement>(
      "[data-cell-control]"
    );
    if (!control) throw new Error("no cell control");

    press(control);
    expect(onCellSave).toHaveBeenCalledWith(10, "mastered", true);
  });

  it("commits on Tab / Shift+Tab and moves grid focus to the adjacent navigable cell", async () => {
    const { cell, onCellSave } = renderGrid(undefined, NAVIGABLE);

    press(cell("10::title"));
    press(cell("10::title"));
    const titleInput = cell("10::title").querySelector("input")!;
    fireEvent.change(titleInput, { target: { value: "One updated" } });
    await act(async () => {
      fireEvent.keyDown(titleInput, { key: "Tab" });
    });

    expect(onCellSave).toHaveBeenCalledWith(10, "title", "One updated");
    expect(cell("10::title").querySelector("input")).toBeNull();
    expect(cell("10::status").hasAttribute("data-selected")).toBe(true);

    press(cell("10::status"));
    fireEvent.keyDown(cell("10::status"), { key: "ArrowRight" });
    expect(cell("10::genre").hasAttribute("data-selected")).toBe(true);
    // Navigate to a text cell on the right (title is first, test Shift+Tab from a second text cell)
    const onSave2 = mock(async () => true);
    const { container } = render(
      <TestDataTable
        data={DATA}
        columns={columns}
        persistStateInUrl={false}
        editableCells={{ ...EDITABLE, notes: { type: "text" } }}
        navigableColumns={NAVIGABLE}
        onCellSave={onSave2}
      />
    );
    const cell2 = (key: string) =>
      container.querySelector<HTMLElement>(`[data-cell="${key}"]`)!;

    press(cell2("10::notes"));
    press(cell2("10::notes"));
    const notesInput = cell2("10::notes").querySelector("input")!;
    fireEvent.change(notesInput, { target: { value: "edited note" } });
    await act(async () => {
      fireEvent.keyDown(notesInput, { key: "Tab", shiftKey: true });
    });

    expect(onSave2).toHaveBeenCalledWith(10, "notes", "edited note");
    expect(cell2("10::notes").querySelector("input")).toBeNull();
    expect(cell2("10::mastered").hasAttribute("data-selected")).toBe(true);
  });

  it("commits valid edits on blur while discarding on Escape", async () => {
    const { cell, onCellSave } = renderGrid();

    press(cell("10::title"));
    press(cell("10::title"));
    const input = cell("10::title").querySelector("input")!;
    fireEvent.change(input, { target: { value: "Saved on blur" } });
    await act(async () => {
      fireEvent.blur(input);
    });

    expect(onCellSave).toHaveBeenCalledTimes(1);
    expect(onCellSave).toHaveBeenCalledWith(10, "title", "Saved on blur");
    expect(cell("10::title").querySelector("input")).toBeNull();

    press(cell("11::title"));
    press(cell("11::title"));
    const input2 = cell("11::title").querySelector("input")!;
    fireEvent.change(input2, { target: { value: "Discarded" } });
    fireEvent.keyDown(input2, { key: "Escape" });

    expect(onCellSave).toHaveBeenCalledTimes(1);
    expect(cell("11::title").querySelector("input")).toBeNull();
    expect(cell("11::title").textContent).toContain("Two");
  });

  it("does not start grid range selection when dragging inside an active editor, while preserving non-editing cell drag selection", () => {
    const { cell } = renderGrid(undefined, NAVIGABLE);

    press(cell("10::title"));
    fireEvent.mouseUp(document);
    press(cell("10::title"));
    fireEvent.mouseUp(document);
    const input = cell("10::title").querySelector("input")!;

    fireEvent.mouseDown(input);
    fireEvent.mouseEnter(cell("11::title"));
    fireEvent.mouseUp(document);

    expect(cell("10::title").querySelector("input")).not.toBeNull();
    expect(cell("11::title").hasAttribute("data-selected")).toBe(false);

    fireEvent.keyDown(input, { key: "Escape" });

    fireEvent.mouseDown(cell("10::title"));
    fireEvent.mouseEnter(cell("11::title"));
    fireEvent.mouseUp(document);

    expect(cell("10::title").hasAttribute("data-selected")).toBe(true);
    expect(cell("11::title").hasAttribute("data-selected")).toBe(true);
  });

  it("keeps rows with context menus selectable on desktop pointers", () => {
    const { container } = render(
      <TestDataTable
        data={DATA}
        columns={columns}
        persistStateInUrl={false}
        editableCells={EDITABLE}
        onCellSave={mock(async () => true)}
        rowActions={{ copyHref: (row) => `/track/${row.id}` }}
      />
    );
    const row = container.querySelector<HTMLElement>("tbody tr")!;
    const classes = row.className.split(/\s+/);
    expect(classes).not.toContain("select-none");
    expect(classes).toContain("coarse:select-none");
  });
});

describe("DataTable ARIA & row click", () => {
  const peek = {
    toPeekRow: (row: Row) => ({ id: row.id, title: row.title }),
    href: (row: Row) => `/track/${row.id}`,
    titleField: "title" as const,
  };

  it("sets grid, editable, read-only, and selection ARIA attributes accurately for editors and viewers", () => {
    const { container, cell, unmount } = renderGrid(undefined, NAVIGABLE);
    // The head and the body are two tables, so the head can pin to the page;
    // assistive technology is told of one grid.
    expect(container.querySelectorAll('[role="grid"]')).toHaveLength(1);
    expect(
      [...container.querySelectorAll("table")].map((table) => [
        table.getAttribute("role"),
        table.parentElement?.parentElement?.getAttribute("role"),
      ])
    ).toEqual([
      ["presentation", "grid"],
      ["presentation", "grid"],
    ]);

    const title = cell("10::title");
    expect(title.getAttribute("role")).toBe("gridcell");
    expect(title.hasAttribute("data-editable")).toBe(true);
    expect(title.hasAttribute("aria-readonly")).toBe(false);
    const hint = container.querySelector(
      `#${CSS.escape(title.getAttribute("aria-describedby") ?? "")}`
    );
    expect(hint?.textContent).toBe("Press Enter to edit");

    const notes = cell("10::notes");
    expect(notes.getAttribute("aria-readonly")).toBe("true");
    expect(notes.hasAttribute("data-editable")).toBe(false);
    expect(notes.hasAttribute("aria-describedby")).toBe(false);

    press(title);
    expect(title.getAttribute("aria-selected")).toBe("true");
    expect(cell("11::title").getAttribute("aria-selected")).toBe("false");
    unmount();

    const viewer = renderGrid("viewer");
    expect(viewer.container.querySelector("[data-editable]")).toBeNull();
    expect(viewer.cell("10::title").getAttribute("aria-readonly")).toBe("true");
  });

  it("peeks on row click by default (marking aria-current) and navigates when tables.rowClick is open", async () => {
    const notesCell = (container: HTMLElement) =>
      container.querySelector<HTMLElement>("tbody tr td:last-child")!;

    const defaultClick = render(
      <TestDataTable
        data={DATA}
        columns={columns}
        persistStateInUrl={false}
        editableCells={EDITABLE}
        onCellSave={mock(async () => true)}
        peek={peek}
      />
    );
    await act(async () => {
      fireEvent.click(notesCell(defaultClick.container));
    });
    expect(routerMock.push).not.toHaveBeenCalled();
    expect(
      defaultClick.container
        .querySelector("tbody tr")
        ?.getAttribute("aria-current")
    ).toBe("true");
    defaultClick.unmount();

    const openClick = render(
      <SettingsProvider
        initial={effectiveSettings({ "tables.rowClick": "open" }, "test")}
      >
        <TestDataTable
          data={DATA}
          columns={columns}
          persistStateInUrl={false}
          editableCells={EDITABLE}
          onCellSave={mock(async () => true)}
          peek={peek}
        />
      </SettingsProvider>
    );
    fireEvent.click(notesCell(openClick.container));
    expect(routerMock.push).toHaveBeenCalledWith("/track/10");
    expect(
      openClick.container
        .querySelector("tbody tr")
        ?.hasAttribute("aria-current")
    ).toBe(false);
  });
});

describe("DataTable type-to-edit", () => {
  function renderTextGrid() {
    const onCellSave = mock(async () => true);
    const { container } = render(
      <TestDataTable
        data={DATA}
        columns={columns}
        persistStateInUrl={false}
        editableCells={{ ...EDITABLE, notes: { type: "text" } }}
        navigableColumns={NAVIGABLE}
        onCellSave={onCellSave}
      />
    );
    const cell = (key: string) =>
      container.querySelector<HTMLElement>(`[data-cell="${key}"]`)!;
    const input = (key: string) =>
      cell(key).querySelector<HTMLInputElement>("input");
    return { container, onCellSave, cell, input };
  }

  it("seeds the editor on printable or astral keys and saves the seeded draft on Enter", async () => {
    const { cell, input, onCellSave } = renderTextGrid();

    press(cell("10::notes"));
    const notPrevented = fireEvent.keyDown(cell("10::notes"), { key: "🎵" });
    expect(notPrevented).toBe(false);
    expect(input("10::notes")?.value).toBe("🎵");

    await act(async () => {
      fireEvent.keyDown(input("10::notes")!, { key: "Enter" });
    });
    expect(onCellSave).toHaveBeenCalledWith(10, "notes", "🎵");
  });

  it("restores the old value on Escape and never carries a stale seed into subsequent edits", () => {
    const { cell, input, onCellSave } = renderTextGrid();

    press(cell("10::notes"));
    fireEvent.keyDown(cell("10::notes"), { key: "x" });
    fireEvent.keyDown(input("10::notes")!, { key: "Escape" });

    expect(input("10::notes")).toBeNull();
    expect(cell("10::notes").textContent).toContain("first");
    expect(onCellSave).not.toHaveBeenCalled();

    fireEvent.keyDown(cell("10::notes"), { key: "Enter" });
    expect(input("10::notes")?.value).toBe("first");
    fireEvent.keyDown(input("10::notes")!, { key: "Escape" });

    fireEvent.keyDown(cell("10::notes"), { key: "ArrowDown" });
    fireEvent.keyDown(cell("11::notes"), { key: "Enter" });
    expect(input("11::notes")?.value).toBe("second");
  });

  it("ignores IME composition, modifier chords, whitespace/named keys, toggle/read-only cells, and nested inputs", () => {
    const writeText = mock(() => Promise.resolve());
    stubGlobal("navigator", { clipboard: { writeText } });
    const { cell, container, input, onCellSave } = renderTextGrid();

    press(cell("10::notes"));
    fireEvent.keyDown(cell("10::notes"), { key: " " });
    fireEvent.keyDown(cell("10::notes"), { key: "F5" });
    fireEvent.keyDown(cell("10::notes"), { key: "x", isComposing: true });
    fireEvent.keyDown(cell("10::notes"), { key: "c", metaKey: true });
    fireEvent.keyDown(cell("10::notes"), { key: "x", ctrlKey: true });
    fireEvent.keyDown(cell("10::notes"), { key: "x", altKey: true });
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(input("10::notes")).toBeNull();

    const nested = document.createElement("input");
    container.querySelector("[role=grid]")?.appendChild(nested);
    expect(fireEvent.keyDown(nested, { key: "x" })).toBe(true);
    expect(input("10::notes")).toBeNull();

    press(cell("10::mastered"));
    expect(fireEvent.keyDown(cell("10::mastered"), { key: "x" })).toBe(true);
    expect(onCellSave).not.toHaveBeenCalled();
  });
});

describe("DataTable draft row keys", () => {
  it("isolates arrows, Enter, and copy inside a draft text input from the grid", async () => {
    const writeText = mock(() => Promise.resolve());
    stubGlobal("navigator", { clipboard: { writeText } });
    const { container } = render(
      <TestDataTable
        data={DATA}
        columns={columns}
        persistStateInUrl={false}
        editableCells={EDITABLE}
        onCellSave={mock(async () => true)}
        entityLabel="track"
        newRow={{
          fields: { title: { type: "text" } },
          onCreate: mock(async () => true),
        }}
      />
    );
    const cell = (key: string) =>
      container.querySelector<HTMLElement>(`[data-cell="${key}"]`)!;

    press(cell("10::title"));
    fireEvent.click(screen.getByRole("button", { name: "+ Add track" }));
    const draft = container.querySelector<HTMLInputElement>(
      'tbody input[type="text"], tbody input:not([type])'
    )!;

    fireEvent.keyDown(draft, { key: "ArrowDown" });
    expect(cell("10::title").hasAttribute("data-selected")).toBe(true);
    expect(cell("11::title").hasAttribute("data-selected")).toBe(false);

    fireEvent.keyDown(draft, { key: "c", metaKey: true });
    expect(writeText).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.keyDown(draft, { key: "Enter" });
    });
    expect(cell("10::title").querySelector("input")).toBeNull();
  });

  it("does not open a cell editor when Enter is pressed on a draft picker button", async () => {
    const { container } = render(
      <TestDataTable
        data={DATA}
        columns={columns}
        persistStateInUrl={false}
        editableCells={EDITABLE}
        onCellSave={mock(async () => true)}
        entityLabel="track"
        newRow={{
          fields: { genre: EDITABLE.genre! },
          onCreate: mock(async () => true),
        }}
      />
    );
    const titleCell = container.querySelector<HTMLElement>(
      '[data-cell="10::title"]'
    )!;
    press(titleCell);
    fireEvent.click(screen.getByRole("button", { name: "+ Add track" }));
    const trigger = Array.from(
      container.querySelectorAll<HTMLElement>("tbody button")
    ).find((button) => button.textContent?.includes("Select..."))!;

    await act(async () => {
      fireEvent.keyDown(trigger, { key: "Enter" });
    });

    expect(titleCell.querySelector("input")).toBeNull();
  });
});

describe("DataTable rename action", () => {
  type GridOptions = {
    role?: MemberRole;
    peeked?: boolean;
    selectable?: boolean;
  };

  function renderRenameGrid({
    role,
    peeked = true,
    selectable = false,
  }: GridOptions = {}) {
    const onCellSave = mock(async () => true);
    const grid = (
      <TestDataTable
        data={DATA}
        columns={columns}
        persistStateInUrl={false}
        editableCells={EDITABLE}
        enableSelection={selectable}
        onBulkDelete={mock(async () => ({ ok: true }))}
        onCellSave={onCellSave}
        rowActions={{ copyHref: (row) => `/track/${row.id}` }}
        peek={
          peeked
            ? {
                toPeekRow: (row) => ({ id: row.id, title: row.title }),
                href: (row) => `/track/${row.id}`,
                titleField: "title",
              }
            : undefined
        }
      />
    );
    const result = render(
      role === undefined ? (
        grid
      ) : (
        <ProjectProvider project={{ id: 1, name: "Project", role }}>
          {grid}
        </ProjectProvider>
      )
    );
    const cell = (key: string) =>
      result.container.querySelector<HTMLElement>(`[data-cell="${key}"]`)!;
    const rows = () =>
      Array.from(result.container.querySelectorAll<HTMLElement>("tbody tr"));
    return { ...result, cell, rows, onCellSave };
  }

  async function openMenu(row: HTMLElement | undefined) {
    if (!row) throw new Error("no row");
    await act(async () => {
      fireEvent.contextMenu(row);
    });
    return screen.findAllByRole("menuitem");
  }

  const names = (items: HTMLElement[]) =>
    items.map((item) => item.textContent?.trim());

  const titleInput = () =>
    screen.queryByRole<HTMLInputElement>("textbox", { name: "Title" });

  async function chooseRename(row: HTMLElement | undefined) {
    await openMenu(row);
    await act(async () => {
      fireEvent.click(screen.getByRole("menuitem", { name: "Rename" }));
    });
  }

  it("withholds Rename from viewers, tables without peek, and multi-row selections", async () => {
    const viewer = renderRenameGrid({ role: "viewer" });
    expect(names(await openMenu(viewer.rows()[0]))).not.toContain("Rename");
    viewer.unmount();

    const noPeek = renderRenameGrid({ role: "editor", peeked: false });
    expect(names(await openMenu(noPeek.rows()[0]))).not.toContain("Rename");
    noPeek.unmount();

    const multi = renderRenameGrid({ role: "editor", selectable: true });
    await act(async () => {
      fireEvent.click(
        screen.getByRole("checkbox", { name: "Select all loaded rows" })
      );
    });
    expect(names(await openMenu(multi.rows()[0]))).not.toContain("Rename");
  });

  it("opens the title editor in the peek panel, discards on Escape, and saves to the grid on Enter", async () => {
    const discarded = renderRenameGrid({ role: "editor" });
    await chooseRename(discarded.rows()[0]);
    const input = titleInput()!;
    expect(input.value).toBe("One");

    fireEvent.change(input, { target: { value: "Discarded" } });
    await act(async () => {
      fireEvent.keyDown(input, { key: "Escape" });
    });
    expect(discarded.onCellSave).not.toHaveBeenCalled();
    expect(discarded.cell("10::title").textContent).toContain("One");
    expect(titleInput()).toBeNull();
    discarded.unmount();

    const saved = renderRenameGrid({ role: "editor" });
    await chooseRename(saved.rows()[0]);
    fireEvent.change(titleInput()!, { target: { value: "One, renamed" } });
    await act(async () => {
      fireEvent.keyDown(titleInput()!, { key: "Enter" });
    });
    expect(saved.onCellSave).toHaveBeenCalledWith(10, "title", "One, renamed");
    expect(saved.cell("10::title").textContent).toContain("One, renamed");
    expect(titleInput()).toBeNull();
  });

  it("does not resume rename when the panel is closed and reopened via Open", async () => {
    const { rows } = renderRenameGrid({ role: "editor" });
    await chooseRename(rows()[0]);
    expect(titleInput()).not.toBeNull();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /^close/i }));
    });
    await openMenu(rows()[0]);
    await act(async () => {
      fireEvent.click(
        screen.getByRole("menuitem", { name: "Open in side panel" })
      );
    });

    expect(rows()[0]?.getAttribute("aria-current")).toBe("true");
    expect(titleInput()).toBeNull();
  });
});

describe("DataTable row rendering", () => {
  const ROWS: Row[] = [
    ...DATA,
    { ...DATA[0]!, id: 12, title: "Three", notes: "third" },
    { ...DATA[1]!, id: 13, title: "Four", notes: "fourth" },
  ];

  function renderCounted(props: Partial<TestDataTableProps<Row>> = {}) {
    const renders = new Map<string, number>();
    const helper = createDataTableHelper<Row>();
    const counted = [
      ...columns,
      helper.accessor((row) => row.id, {
        id: "renders",
        header: "Renders",
        cell: ({ row }) => {
          renders.set(row.id, (renders.get(row.id) ?? 0) + 1);
          return null;
        },
      }),
    ];
    const result = render(
      <TestDataTable
        data={ROWS}
        columns={counted}
        persistStateInUrl={false}
        {...props}
      />
    );
    const rows = () =>
      Array.from(result.container.querySelectorAll<HTMLElement>("tbody tr"));
    return { ...result, renders, rows };
  }

  it("re-renders only the two rows a cursor move touches", () => {
    const { renders, rows } = renderCounted();
    pressHotkey("j");
    expect(rows()[0]?.hasAttribute("data-cursor")).toBe(true);

    renders.clear();
    pressHotkey("j");

    expect(rows()[1]?.hasAttribute("data-cursor")).toBe(true);
    expect(Object.fromEntries(renders)).toEqual({ "10": 1, "11": 1 });
  });

  it("re-renders only the affected rows on selection tick", () => {
    const { renders, rows } = renderCounted({ enableSelection: true });
    const tick = (row: HTMLElement | undefined) => {
      const box = row?.querySelector<HTMLElement>('[aria-label="Select row"]');
      if (!box) throw new Error("no row checkbox");
      fireEvent.click(box);
    };

    renders.clear();
    tick(rows()[2]);
    expect(Object.fromEntries(renders)).toEqual({ "12": 1 });

    renders.clear();
    tick(rows()[0]);
    expect(Object.fromEntries(renders)).toEqual({ "10": 1, "12": 1 });
  });

  it("re-renders a mounted row when a column is hidden", () => {
    let table: DataTableConfigValue<Row>["table"] | undefined;
    function TableProbe() {
      table = useDataTableConfig<Row>().table;
      return null;
    }
    render(
      <DataTable<Row> data={DATA} columns={columns} deleteKind="track">
        <TableProbe />
        <DataTable.Grid<Row> />
      </DataTable>
    );
    expect(screen.getByText("Rock")).toBeTruthy();

    act(() => table?.getColumn("genre")?.toggleVisibility(false));

    expect(screen.queryByText("Rock")).toBeNull();
    expect(screen.getByText("One")).toBeTruthy();
  });

  const TWENTY_ROWS: Row[] = Array.from({ length: 20 }, (_, i) => ({
    ...DATA[i % 2]!,
    id: 100 + i,
    title: `Track ${i}`,
    notes: `note ${i}`,
  }));

  it("re-renders at most two rows when moving cell focus across a 20-row table", () => {
    const { container, renders } = renderCounted({
      data: TWENTY_ROWS,
      navigableColumns: ["title", "genre"],
    });
    const cell = (key: string) => {
      const el = container.querySelector<HTMLElement>(`[data-cell="${key}"]`);
      if (!el) throw new Error(`missing cell ${key}`);
      return el;
    };

    // Initial focus on row 5 touches row 0 (tabIndex fallback clears) and row 5.
    renders.clear();
    press(cell("105::title"));
    expect(cell("105::title").getAttribute("tabindex")).toBe("0");
    expect(cell("100::title").getAttribute("tabindex")).toBe("-1");
    expect(Object.fromEntries(renders)).toEqual({ "100": 1, "105": 1 });

    // Moving focus from row 5 to row 6 via click touches only rows 5 and 6.
    renders.clear();
    press(cell("106::title"));
    expect(cell("106::title").getAttribute("tabindex")).toBe("0");
    expect(cell("105::title").getAttribute("tabindex")).toBe("-1");
    expect(Object.fromEntries(renders)).toEqual({ "105": 1, "106": 1 });

    // Moving focus to another row (row 12) touches only rows 6 and 12.
    renders.clear();
    press(cell("112::genre"));
    expect(cell("112::genre").getAttribute("tabindex")).toBe("0");
    expect(Object.fromEntries(renders)).toEqual({ "106": 1, "112": 1 });

    // Moving focus via ArrowDown from row 12 to row 13 touches only rows 12 and 13.
    renders.clear();
    fireEvent.focus(cell("112::genre"));
    pressHotkey("ArrowDown");
    expect(cell("113::genre").getAttribute("tabindex")).toBe("0");
    expect(Object.fromEntries(renders)).toEqual({ "112": 1, "113": 1 });
  });

  it("re-renders only the edited row when opening and closing an inline editor", () => {
    const { container, renders } = renderCounted({
      data: TWENTY_ROWS,
      editableCells: {
        title: { type: "text" },
        genre: { type: "text" },
      },
      onCellSave: async () => true,
    });
    const cell = (key: string) => {
      const el = container.querySelector<HTMLElement>(`[data-cell="${key}"]`);
      if (!el) throw new Error(`missing cell ${key}`);
      return el;
    };

    // Focus row 7's title cell first.
    press(cell("107::title"));

    // Second click opens the inline editor on row 7 — only row 7 re-renders.
    renders.clear();
    press(cell("107::title"));
    expect(cell("107::title").hasAttribute("data-editing")).toBe(true);
    expect(Object.fromEntries(renders)).toEqual({ "107": 1 });

    // Pressing Escape closes the inline editor — only row 7 re-renders.
    const input = cell("107::title").querySelector("input");
    if (!input) throw new Error("expected inline editor input");
    renders.clear();
    fireEvent.keyDown(input, { key: "Escape" });
    expect(cell("107::title").hasAttribute("data-editing")).toBe(false);
    expect(Object.fromEntries(renders)).toEqual({ "107": 1 });
  });

  it("updates table CSS width variables during live column resize with zero row re-renders", () => {
    const { container, renders } = renderCounted({ data: TWENTY_ROWS });
    const tableEl = container.querySelector("table") as HTMLTableElement;
    const handle = screen.getByRole("separator", {
      name: "Resize Title column",
    });

    const initialWidth = tableEl.style.getPropertyValue("--col-0-size");
    expect(initialWidth).toMatch(/^\d+px$/);

    renders.clear();
    fireEvent.mouseDown(handle, { clientX: 200 });
    fireEvent.mouseMove(document, { clientX: 240 });
    fireEvent.mouseMove(document, { clientX: 280 });
    fireEvent.mouseUp(document, { clientX: 280 });

    const resizedWidth = tableEl.style.getPropertyValue("--col-0-size");
    expect(Number.parseInt(resizedWidth, 10)).toBe(
      Number.parseInt(initialWidth, 10) + 80
    );
    expect(Object.fromEntries(renders)).toEqual({});
  });
});
