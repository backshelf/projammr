import { press, renderGrid } from "@/components/tables/test-support";
import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it } from "bun:test";

const titles = (container: HTMLElement) =>
  Array.from(container.querySelectorAll('tbody [data-cell$="::title"]')).map(
    (cell) => cell.textContent
  );

describe("Grid", () => {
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

  it("shows emptyText only when the table has no rows", () => {
    const empty = renderGrid(undefined, undefined, {
      data: [],
      emptyText: "Nothing here.",
    });
    expect(screen.getByText("Nothing here.")).not.toBeNull();
    expect(titles(empty.container)).toEqual([]);
    empty.unmount();

    renderGrid(undefined, undefined, { emptyText: "Nothing here." });
    expect(screen.queryByText("Nothing here.")).toBeNull();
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
});
