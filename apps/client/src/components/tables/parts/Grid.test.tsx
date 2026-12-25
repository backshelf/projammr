import { press, renderGrid } from "@/components/tables/test-support";
import { act, fireEvent, screen } from "@testing-library/react";
import { stubGlobal, unstubAllGlobals } from "@workspace/test/globals";
import { RESIZE_SETTLE_MS } from "@workspace/ui/lib/resize-observer";
import { afterEach, describe, expect, it, jest } from "bun:test";

const titles = (container: HTMLElement) =>
  Array.from(container.querySelectorAll('tbody [data-cell$="::title"]')).map(
    (cell) => cell.textContent
  );

describe("Grid", () => {
  afterEach(() => {
    jest.useRealTimers();
    unstubAllGlobals();
  });

  it("reorders rows on sortable header clicks and renders unsortable headers as plain headings", () => {
    const { container, unmount } = renderGrid();
    expect(titles(container)).toEqual(["One", "Two"]);

    const sortByGenre = screen.getByRole("button", { name: /Genre/ });
    fireEvent.click(sortByGenre);
    expect(titles(container)).toEqual(["Two", "One"]);
    fireEvent.click(sortByGenre);
    expect(titles(container)).toEqual(["One", "Two"]);
    unmount();

    renderGrid(undefined, undefined, {
      columns: [
        {
          id: "title",
          header: "Title",
          accessorFn: (row) => row.title,
          enableSorting: false,
        },
      ],
    });
    expect(screen.queryByRole("button", { name: /Title/ })).toBeNull();
    expect(screen.getByRole("columnheader", { name: /Title/ })).not.toBeNull();
  });

  it("shows the default order on its header, unwritten, and lets a click reverse it and return", () => {
    renderGrid(undefined, undefined, {
      defaultSort: { id: "genre", desc: true },
    });
    const sortOf = (name: RegExp) =>
      screen.getByRole("columnheader", { name }).getAttribute("aria-sort");
    const genre = screen.getByRole("button", { name: /Genre/ });

    expect(sortOf(/Genre/)).toBe("descending");
    expect(window.location.search).not.toContain("sort=");
    fireEvent.click(genre);
    expect(sortOf(/Genre/)).toBe("ascending");
    fireEvent.click(genre);
    expect(sortOf(/Genre/)).toBe("descending");

    fireEvent.click(screen.getByRole("button", { name: /Title/ }));
    expect(sortOf(/Genre/)).toBe("none");
    expect(sortOf(/Title/)).toBe("ascending");
  });

  it("shows emptyText only when the table has no rows", () => {
    const empty = renderGrid(undefined, undefined, {
      data: [],
      emptyText: "Nothing here.",
      emptyDescription: "A thing goes here.",
    });
    expect(screen.getByText("Nothing here.")).not.toBeNull();
    expect(screen.getByText("A thing goes here.")).not.toBeNull();
    expect(titles(empty.container)).toEqual([]);
    empty.unmount();

    renderGrid(undefined, undefined, { emptyText: "Nothing here." });
    expect(screen.queryByText("Nothing here.")).toBeNull();
  });

  it("scrolls the pinned head and the body sideways together", () => {
    const { container } = renderGrid();
    const [head, body] = [
      ...container.querySelectorAll<HTMLElement>(
        '[data-slot="table-container"]'
      ),
    ];
    if (!head || !body) throw new Error("expected a head and a body");
    expect(head.className).toContain("sticky");
    expect(head.querySelector("thead")).not.toBeNull();
    expect(body.querySelector("thead")).toBeNull();

    body.scrollLeft = 40;
    fireEvent.scroll(body);
    expect(head.scrollLeft).toBe(40);
    head.scrollLeft = 0;
    fireEvent.scroll(head);
    expect(body.scrollLeft).toBe(0);

    // The body's columns are sized by its own colgroup, one per head cell.
    expect(body.querySelectorAll("col").length).toBe(
      head.querySelectorAll("th").length
    );
  });

  it("says a search left nothing, not that the table is empty, and clears it", () => {
    const { container } = renderGrid(undefined, undefined, {
      emptyText: "No tracks yet",
      noMatchText: "No tracks match",
    });
    fireEvent.change(
      screen.getAllByRole("searchbox", { name: "Search the table" })[0]!,
      { target: { value: "zzz" } }
    );
    expect(titles(container)).toEqual([]);
    expect(screen.getByText("No tracks match")).not.toBeNull();
    expect(screen.queryByText("No tracks yet")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(titles(container)).toEqual(["One", "Two"]);
  });

  it("lifts cell clipping while editing so floating validation errors stay visible", () => {
    const { cell } = renderGrid();
    const titleCell = cell("10::title");

    expect(titleCell.querySelector(".clip-cell")).not.toBeNull();

    press(titleCell);
    press(titleCell);

    expect(titleCell.hasAttribute("data-editing")).toBe(true);
    expect(titleCell.querySelector(".clip-cell")).toBeNull();
  });

  it("sets explicit pixel widths on the table and title column so table-fixed never crushes pinned titles", () => {
    const { container } = renderGrid(undefined, undefined, {
      columns: [
        {
          id: "title",
          header: "Title",
          size: 280,
          accessorFn: (row) => row.title,
        },
        {
          id: "genre",
          header: "Genre",
          size: 150,
          accessorFn: (row) => row.genre,
        },
      ],
    });

    const table = container.querySelector("table") as HTMLTableElement;
    expect(table.style.width).toBe("430px");
    expect(table.style.getPropertyValue("--col-0-size")).toBe("280px");
    expect(table.style.getPropertyValue("--col-1-size")).toBe("150px");

    const titleHead = screen.getByRole("columnheader", { name: /Title/ });
    expect(titleHead.style.width).toBe("280px");

    const titleCell = container.querySelector(
      'tbody [data-cell="10::title"]'
    ) as HTMLTableCellElement;
    expect(titleCell.style.width).toBe("var(--col-0-size)");
  });

  it("adds title tooltips on sortable and unsortable table headers", () => {
    renderGrid(undefined, undefined, {
      columns: [
        {
          id: "title",
          header: "Title",
          size: 280,
          accessorFn: (row) => row.title,
        },
        {
          id: "priority",
          header: "Priority",
          size: 124,
          enableSorting: false,
          accessorFn: (row) => row.genre,
        },
      ],
    });

    const titleHeaderButton = screen.getByRole("button", { name: /Title/ });
    expect(titleHeaderButton.getAttribute("title")).toBe("Title");

    const priorityHeader = screen.getByRole("columnheader", {
      name: /Priority/,
    });
    expect(priorityHeader.querySelector("[title='Priority']")).not.toBeNull();
  });

  it("exposes dynamic aria-sort on sortable headers and hides sort icons from assistive tech", () => {
    renderGrid(undefined, undefined, {
      columns: [
        {
          id: "title",
          header: "Title",
          accessorFn: (row) => row.title,
        },
        {
          id: "genre",
          header: "Genre",
          accessorFn: (row) => row.genre,
        },
        {
          id: "plain",
          header: "Plain",
          enableSorting: false,
          accessorFn: (row) => row.title,
        },
      ],
    });

    const genreHeader = screen.getByRole("columnheader", { name: /Genre/ });
    const plainHeader = screen.getByRole("columnheader", { name: /Plain/ });
    const sortByGenre = screen.getByRole("button", { name: /Genre/ });

    expect(genreHeader.getAttribute("aria-sort")).toBe("none");
    expect(plainHeader.hasAttribute("aria-sort")).toBe(false);
    expect(sortByGenre.querySelector("svg")?.getAttribute("aria-hidden")).toBe(
      "true"
    );

    fireEvent.click(sortByGenre);
    expect(genreHeader.getAttribute("aria-sort")).toBe("ascending");

    fireEvent.click(sortByGenre);
    expect(genreHeader.getAttribute("aria-sort")).toBe("descending");
  });

  it("resizes columns via keyboard on focusable separators without hiding on coarse pointers", () => {
    renderGrid(undefined, undefined, {
      columns: [
        {
          id: "title",
          header: "Title",
          size: 200,
          minSize: 80,
          maxSize: 400,
          accessorFn: (row) => row.title,
        },
        {
          id: "genre",
          header: "Genre",
          size: 150,
          accessorFn: (row) => row.genre,
        },
      ],
    });

    const separator = screen.getByRole("separator", {
      name: "Resize Title column",
    });
    expect(separator.getAttribute("tabindex")).toBe("0");
    expect(separator.getAttribute("aria-valuenow")).toBe("200");
    expect(separator.getAttribute("aria-valuemin")).toBe("80");
    expect(separator.getAttribute("aria-valuemax")).toBe("400");
    expect(separator.getAttribute("aria-valuetext")).toBe("200 pixels");
    expect(separator.className).not.toContain("coarse:hidden");

    const titleHead = screen.getByRole("columnheader", { name: /Title/ });
    expect(titleHead.style.width).toBe("200px");

    // ArrowRight widens by 16px; Shift+ArrowRight widens by 48px.
    fireEvent.keyDown(separator, { key: "ArrowRight" });
    expect(titleHead.style.width).toBe("216px");
    expect(separator.getAttribute("aria-valuenow")).toBe("216");

    fireEvent.keyDown(separator, { key: "ArrowRight", shiftKey: true });
    expect(titleHead.style.width).toBe("264px");

    // ArrowLeft narrows by 16px; Shift+ArrowLeft narrows by 48px.
    fireEvent.keyDown(separator, { key: "ArrowLeft" });
    expect(titleHead.style.width).toBe("248px");

    fireEvent.keyDown(separator, { key: "ArrowLeft", shiftKey: true });
    expect(titleHead.style.width).toBe("200px");

    // Home jumps to minSize; End jumps to maxSize.
    fireEvent.keyDown(separator, { key: "Home" });
    expect(titleHead.style.width).toBe("80px");
    expect(separator.getAttribute("aria-valuetext")).toBe("80 pixels");

    fireEvent.keyDown(separator, { key: "End" });
    expect(titleHead.style.width).toBe("400px");
    expect(separator.getAttribute("aria-valuetext")).toBe("400 pixels");
  });

  it("opens a single-pointer Narrow, Widen, and Reset popover on click or Enter", async () => {
    renderGrid(undefined, undefined, {
      columns: [
        {
          id: "title",
          header: "Title",
          size: 200,
          minSize: 80,
          maxSize: 216,
          accessorFn: (row) => row.title,
        },
        {
          id: "genre",
          header: "Genre",
          size: 150,
          accessorFn: (row) => row.genre,
        },
      ],
    });

    const separator = screen.getByRole("separator", {
      name: "Resize Title column",
    });
    const titleHead = screen.getByRole("columnheader", { name: /Title/ });

    // Open via click.
    fireEvent.click(separator);

    const narrow = await screen.findByRole("button", {
      name: "Narrow Title column",
    });
    const widen = screen.getByRole("button", { name: "Widen Title column" });
    const reset = screen.getByRole("button", {
      name: "Reset Title column width",
    });

    expect(reset.hasAttribute("disabled")).toBe(true);

    // Widen to maxSize (216) -> disables Widen, enables Reset.
    fireEvent.click(widen);
    expect(titleHead.style.width).toBe("216px");
    expect(widen.hasAttribute("disabled")).toBe(true);
    expect(reset.hasAttribute("disabled")).toBe(false);

    // Narrow back by 16px.
    fireEvent.click(narrow);
    expect(titleHead.style.width).toBe("200px");
    expect(widen.hasAttribute("disabled")).toBe(false);

    // Reset clears custom sizing and disables Reset again.
    fireEvent.click(reset);
    expect(titleHead.style.width).toBe("200px");
    expect(reset.hasAttribute("disabled")).toBe(true);

    // Close and re-open via Enter key.
    fireEvent.click(separator);
    fireEvent.keyDown(separator, { key: "Enter" });
    expect(
      await screen.findByRole("button", { name: "Widen Title column" })
    ).toBeTruthy();
  });

  it("coalesces rapid ResizeObserver container width changes into one settled table width update", () => {
    jest.useFakeTimers();
    let roCallback: ResizeObserverCallback | null = null;
    stubGlobal(
      "ResizeObserver",
      class {
        constructor(cb: ResizeObserverCallback) {
          roCallback = cb;
        }
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    );

    const { container } = renderGrid(undefined, undefined, {
      columns: [
        {
          id: "title",
          header: "Title",
          size: 280,
          accessorFn: (row) => row.title,
        },
        {
          id: "genre",
          header: "Genre",
          size: 150,
          accessorFn: (row) => row.genre,
        },
      ],
    });

    const table = container.querySelector("table") as HTMLTableElement;
    // Initial non-zero observation applies immediately.
    act(() => {
      roCallback!(
        [
          {
            contentRect: { width: 600, height: 300 } as DOMRectReadOnly,
          } as ResizeObserverEntry,
        ],
        {} as ResizeObserver
      );
    });
    expect(table.style.width).toBe("600px");

    // Rapid resize updates do not recalculate table width on intermediate frames.
    act(() => {
      for (const width of [660, 720, 780, 900]) {
        roCallback!(
          [
            {
              contentRect: { width, height: 300 } as DOMRectReadOnly,
            } as ResizeObserverEntry,
          ],
          {} as ResizeObserver
        );
        jest.advanceTimersByTime(30);
      }
    });
    expect(table.style.width).toBe("600px");

    // Once resize settles, table width updates once to the final width.
    act(() => {
      jest.advanceTimersByTime(RESIZE_SETTLE_MS);
    });
    expect(table.style.width).toBe("900px");
    expect(table.style.getPropertyValue("--col-0-size")).toBe("750px");
  });
});
