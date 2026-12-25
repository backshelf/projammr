import type { Row } from "@/components/tables/test-support";
import { act, fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, mock } from "bun:test";

// The panel has its own suite; this one is about the handle in the id cell.
mock.module("@/components/tables/PeekPanel", () => ({
  PeekPanel: () => null,
}));

const { DATA, renderGrid } = await import("@/components/tables/test-support");
const { idColumn } = await import("@/components/tables/columns");
const { createAppColumnHelper } =
  await import("@/components/tables/data-table-hook");

const helper = createAppColumnHelper<Row>();
const columns = helper.columns([
  idColumn(helper),
  helper.accessor((row) => row.title, { id: "title", header: "Title" }),
]);

const peek = {
  toPeekRow: (row: Row) => ({ id: row.id, title: row.title }),
  href: (row: Row) => `/track/${row.id}`,
  titleField: "title",
};

function renderIds(overrides: Parameters<typeof renderGrid>[2] = {}) {
  return renderGrid(undefined, undefined, {
    columns,
    entityLabel: "track",
    editableCells: {},
    ...overrides,
  });
}

const handle = (id: number) =>
  screen.getByRole<HTMLButtonElement>("button", { name: `Peek track ${id}` });

const press = (id: number) =>
  act(async () => {
    fireEvent.click(handle(id));
  });

describe("the id cell's peek handle", () => {
  it("opens, switches between rows, and toggles closed with aria-expanded", async () => {
    renderIds({ peek });
    expect(handle(10).getAttribute("aria-expanded")).toBe("false");

    await press(10);
    expect(handle(10).getAttribute("aria-expanded")).toBe("true");
    expect(handle(11).getAttribute("aria-expanded")).toBe("false");

    await press(11);
    expect(handle(10).getAttribute("aria-expanded")).toBe("false");
    expect(handle(11).getAttribute("aria-expanded")).toBe("true");

    await press(11);
    expect(handle(11).getAttribute("aria-expanded")).toBe("false");
  });

  it("renders the id as plain text when the table has no peek", () => {
    renderIds();

    expect(screen.queryByRole("button", { name: /^Peek track/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /side panel/ })).toBeNull();
    for (const { id } of DATA) {
      expect(screen.getByText(String(id))).toBeTruthy();
    }
  });
});
