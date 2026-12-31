import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";

import { ProjectProvider } from "@/hooks/use-project-role";
import type { MemberRole, SavedView } from "@workspace/api/api";
import { MotionProvider } from "@workspace/ui/components/motion-provider";

import type { SavedViewsConfig } from "../generic-table-types";
import { FilterSheet, type FilterSheetProps } from "./FilterSheet";

afterEach(cleanup);

const ownView: SavedView = {
  id: 7,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  projectId: 1,
  ownerId: "user-1",
  shared: false,
  canShare: true,
  canDelete: true,
  owner: { id: "user-1", name: "Owner" },
  name: "Mine",
  kind: "track",
  config: { query: "q=Mine" },
};

const othersView: SavedView = {
  ...ownView,
  id: 9,
  ownerId: "user-2",
  shared: true,
  canShare: false,
  canDelete: false,
  owner: { id: "user-2", name: "Alex" },
  name: "Alex's View",
  config: { query: "q=Alex" },
};

function viewsConfig(views: SavedView[]): SavedViewsConfig {
  return {
    views,
    me: "user-1",
    onSave: mock(async () => true),
    onDelete: mock(async () => true),
    onEdit: mock(async () => true),
    onShare: mock(async () => true),
    defaultViewId: null,
    onSetDefault: mock(async () => true),
    onClearDefault: mock(async () => true),
  };
}

const baseProps: Omit<FilterSheetProps, "savedViews"> = {
  open: true,
  onOpenChange: mock(),
  columnFilters: {},
  onFiltersChange: mock(),
  sortColumns: [],
  activeGroupKey: null,
  onGroupChange: mock(),
  onApplyView: mock(),
  viewQuery: () => "",
};

function renderSheet(savedViews: SavedViewsConfig, role: MemberRole) {
  return render(
    <ProjectProvider project={{ id: 1, name: "Project", role }}>
      <FilterSheet {...baseProps} savedViews={savedViews} />
    </ProjectProvider>,
    { wrapper: MotionProvider }
  );
}

async function openRowMenu(name: RegExp) {
  fireEvent.click(screen.getByRole("button", { name }));
  await act(async () => {});
}

describe("FilterSheet", () => {
  it("enforces view ownership and admin permissions in the Views section", async () => {
    const savedViews = viewsConfig([ownView, othersView]);
    renderSheet(savedViews, "editor");

    await openRowMenu(/more actions for mine/i);
    expect(screen.getByRole("menuitem", { name: "Delete" })).toBeTruthy();
    fireEvent.click(screen.getByRole("menuitem", { name: "Share" }));
    await act(async () => {});
    expect(savedViews.onShare).toHaveBeenCalledWith(7, true);

    await openRowMenu(/more actions for alex's view/i);
    expect(screen.queryByRole("menuitem", { name: "Share" })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "Delete" })).toBeNull();

    cleanup();
    renderSheet(viewsConfig([{ ...othersView, canDelete: true }]), "admin");
    await openRowMenu(/more actions for alex's view/i);
    expect(screen.getByRole("menuitem", { name: "Delete" })).toBeTruthy();
    expect(screen.queryByRole("menuitem", { name: "Share" })).toBeNull();
  });

  it("lists Sort first, led by last activity, title and status", () => {
    const column = (id: string, header: string) => ({
      id,
      columnDef: { header },
      getIsSorted: () => false as const,
      toggleSorting: mock(),
      clearSorting: mock(),
    });
    render(
      <ProjectProvider project={{ id: 1, name: "P", role: "editor" }}>
        <FilterSheet
          {...baseProps}
          filterColumns={[
            {
              id: "status",
              label: "Status",
              param: "status",
              options: [{ value: "1", label: "Mixing" }],
            },
          ]}
          sortColumns={[
            column("id", "ID"),
            column("status", "Status"),
            column("isrc", "ISRC"),
            column("title", "Title"),
            column("lastActivityAt", "Last activity"),
          ]}
          defaultSort={{ id: "lastActivityAt", desc: true }}
        />
      </ProjectProvider>,
      { wrapper: MotionProvider }
    );

    expect(
      screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)
    ).toEqual(["Filter & sort", "Sort", "Filters"]);
    expect(
      screen
        .getAllByRole("button", { name: /^Sort by/ })
        .map((row) => row.textContent)
    ).toEqual(["Last activity", "Title", "Status", "ID", "ISRC"]);
    // Nobody counted the options, so none claims to have no rows.
    fireEvent.click(screen.getByRole("button", { name: /^Status/ }));
    expect(screen.getByRole("radio", { name: "Mixing" }).textContent).toBe(
      "Mixing"
    );
  });

  it("resets all filters and grouping on Reset all", () => {
    const onApplyView = mock();
    render(
      <ProjectProvider project={{ id: 1, name: "P", role: "editor" }}>
        <FilterSheet
          {...baseProps}
          onApplyView={onApplyView}
          columnFilters={{ status: "2" }}
        />
      </ProjectProvider>,
      { wrapper: MotionProvider }
    );

    fireEvent.click(screen.getByRole("button", { name: "Reset all" }));
    expect(onApplyView).toHaveBeenCalledWith("");
  });
});
