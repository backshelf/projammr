import { act, fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";

import type { DataTableProps } from "../generic-table-types";
import { renderGrid, type Row } from "../test-support";

type HappyWindow = { happyDOM: { setURL(url: string): void } };
const happyDOM = (window as unknown as HappyWindow).happyDOM;
const START_URL = window.location.href;

function locate(search = "") {
  happyDOM.setURL(`http://localhost/project/1/tracks${search}`);
}

afterEach(() => happyDOM.setURL(START_URL));

const filterColumns: NonNullable<DataTableProps<Row>["filterColumns"]> = [
  {
    id: "status",
    label: "Stage",
    param: "status",
    options: [{ value: "2", label: "Mixing" }],
  },
  {
    id: "genre",
    label: "Style",
    param: "genre",
    options: [{ value: "Rock", label: "Rock" }],
  },
];

const groupByOptions = [{ id: "genre", label: "Genre" }];

const savedViews: NonNullable<DataTableProps<Row>["savedViews"]> = {
  views: [],
  me: "user-1",
  onSave: mock(async () => true),
  onDelete: mock(async () => true),
  onEdit: mock(async () => true),
  onShare: mock(async () => true),
  defaultViewId: null,
  onSetDefault: mock(async () => true),
  onClearDefault: mock(async () => true),
};

async function renderOwningUrl(overrides: Partial<DataTableProps<Row>>) {
  locate();
  const result = renderGrid(undefined, undefined, {
    persistStateInUrl: true,
    ...overrides,
  });
  await act(async () => {});
  return result;
}

describe("Toolbar", () => {
  it("filters rows locally and keeps desktop and phone search inputs in sync", () => {
    renderGrid();
    const [desktop, phone] = screen.getAllByLabelText("Search the table");
    fireEvent.change(desktop!, { target: { value: "Two" } });

    expect(screen.queryByText("One")).toBeNull();
    expect(screen.getByText("Two")).toBeTruthy();
    expect((phone as HTMLInputElement).value).toBe("Two");
  });

  it("hides and reorders columns from the column settings menu", async () => {
    renderGrid();
    const headers = () =>
      screen.getAllByRole("columnheader").map((h) => h.textContent);
    expect(headers().findIndex((t) => /title/i.test(t ?? ""))).toBeLessThan(
      headers().findIndex((t) => /status/i.test(t ?? ""))
    );

    fireEvent.click(screen.getByRole("button", { name: /columns/i }));
    await act(async () => {});
    fireEvent.click(await screen.findByRole("checkbox", { name: /genre/i }));
    expect(screen.queryByRole("columnheader", { name: /genre/i })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /move title down/i }));
    expect(headers().findIndex((t) => /title/i.test(t ?? ""))).toBeGreaterThan(
      headers().findIndex((t) => /status/i.test(t ?? ""))
    );
    expect(screen.getByRole("button", { name: "Drag Title" })).toBeTruthy();
  });

  it("hides URL-owned filter, group-by, views, and reset controls on embedded tables", () => {
    renderGrid(undefined, undefined, {
      persistStateInUrl: false,
      filterColumns,
      groupByOptions,
      savedViews,
    });

    expect(screen.queryByRole("button", { name: /stage/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /group by/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /views/i })).toBeNull();
    expect(screen.queryByText("Reset view")).toBeNull();
    expect(screen.getByRole("button", { name: /columns/i })).toBeTruthy();
  });

  it("points a big embedded table to the list that can filter it, and leaves a short one alone", () => {
    const wholeList = { label: "Filter in All rows", href: "/rows?set=3" };
    const serverPage = { rowCount: 99, load: async () => ({}) as never };
    const { unmount } = renderGrid(undefined, undefined, {
      persistStateInUrl: false,
      wholeList,
      serverPage,
    });
    const [link] = screen.getAllByRole("link", { name: "Filter in All rows" });
    expect(link!.getAttribute("href")).toBe("/rows?set=3");
    unmount();

    renderGrid(undefined, undefined, { persistStateInUrl: false, wholeList });
    expect(
      screen.queryByRole("link", { name: "Filter in All rows" })
    ).toBeNull();
  });

  it("adds, displays, and clears inline filter pills behind Add filter", async () => {
    await renderOwningUrl({ filterColumns });
    expect(screen.queryByRole("button", { name: /stage/i })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Add filter" }));
    await act(async () => {});
    fireEvent.click(screen.getByRole("menuitem", { name: "Stage" }));
    await act(async () => {});
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: /mixing/i }));
    await act(async () => {});

    expect(screen.getByRole("button", { name: /stage: mixing/i })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Clear Stage filter" }));
    await act(async () => {});
    expect(screen.queryByRole("button", { name: /stage/i })).toBeNull();
  });

  it("switches URL filter presets atomically", async () => {
    locate("?unassigned=true");
    renderGrid(undefined, undefined, {
      persistStateInUrl: true,
      filterColumns,
      filterPresets: [
        { id: "all", label: "All", params: {} },
        {
          id: "unassigned",
          label: "Unassigned",
          params: { unassigned: "true" },
        },
        { id: "not-in-dit", label: "Not in dit", params: { inDit: "false" } },
      ],
    });
    await act(async () => {});

    const unassignedBtn = screen.getByRole("button", { name: "Unassigned" });
    const notInDitBtn = screen.getByRole("button", { name: "Not in dit" });
    expect(unassignedBtn.getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(notInDitBtn);
    await act(async () => {});
    expect(notInDitBtn.getAttribute("aria-pressed")).toBe("true");
    expect(unassignedBtn.getAttribute("aria-pressed")).toBe("false");
  });

  it("counts active column filters on the phone Filter button and clears view on Reset view", async () => {
    locate("?status=2&q=demo");
    renderGrid(undefined, undefined, {
      persistStateInUrl: true,
      filterColumns,
    });
    await act(async () => {});

    expect(
      screen.getByRole("button", { name: "Filter (1 active)" })
    ).toBeTruthy();
    const [search] = screen.getAllByLabelText("Search the table");
    expect((search as HTMLInputElement).value).toBe("demo");

    fireEvent.click(screen.getByText("Reset view"));
    await act(async () => {});
    expect((search as HTMLInputElement).value).toBe("");
  });

  it("labels the mobile sheet trigger Sort on embedded tables and Options when selection is enabled", () => {
    const sortOnly = renderGrid(undefined, undefined, {
      persistStateInUrl: false,
      enableSelection: false,
    });
    expect(screen.getByRole("button", { name: "Sort" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Filter" })).toBeNull();
    sortOnly.unmount();

    renderGrid(undefined, undefined, {
      persistStateInUrl: false,
      enableSelection: true,
    });
    expect(screen.getByRole("button", { name: "Options" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Filter" })).toBeNull();
  });
});
