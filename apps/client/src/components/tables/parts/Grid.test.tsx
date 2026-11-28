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
});
