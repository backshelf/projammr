import {
  CommandRegistry,
  useKeymapState,
} from "@/components/commands/provider";
import { TABLE_COMMANDS } from "@/components/commands/tables";
import type { ActionContext } from "@/components/commands/types";
import type { DataTableProps } from "@/components/tables/DataTable";
import type { TableAction } from "@/components/tables/generic-table-types";
import type { Row } from "@/components/tables/test-support";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { useLayoutEffect } from "react";

const { DATA, columns } = await import("@/components/tables/test-support");
const { DataTable } = await import("@/components/tables/DataTable");
const { useTableUrlState } =
  await import("@/components/tables/use-table-url-state");
const { useDataTable } = await import("@/components/tables/data-table-context");
const { ProjectProvider } = await import("@/hooks/use-project-role");
const { idColumn } = await import("@/components/tables/columns");
const { createAppColumnHelper } =
  await import("@/components/tables/data-table-hook");

const STUB_CONTEXT = {} as ActionContext;

function scopeProbe() {
  let current: string[] = [];
  function Probe() {
    const { scope } = useKeymapState();
    useLayoutEffect(() => {
      current = scope;
    });
    return null;
  }
  return { Probe, scope: () => current };
}

type HappyWindow = { happyDOM: { setURL(url: string): void } };
const happyDOM = (window as unknown as HappyWindow).happyDOM;
const START_URL = window.location.href;
const locate = (search = "") =>
  happyDOM.setURL(`http://localhost/project/1/tracks${search}`);

beforeEach(() => {
  locate();
});
afterEach(() => happyDOM.setURL(START_URL));

type RootProps = Omit<DataTableProps<Row>, "children" | "deleteKind">;

function GridOnly(props: RootProps) {
  return (
    <DataTable<Row> {...props} deleteKind="track">
      <DataTable.Grid<Row> />
    </DataTable>
  );
}

function UrlOwnedGrid(props: Omit<RootProps, "urlState">) {
  const urlState = useTableUrlState({ navigate: Boolean(props.serverPage) });
  return <GridOnly {...props} urlState={urlState} />;
}

describe("DataTable", () => {
  it("adopts URL filters when given a URL source, and stays local without one", async () => {
    locate("?q=Two");
    const owned = render(<UrlOwnedGrid data={DATA} columns={columns} />);
    await act(async () => {});
    expect(screen.queryByText("One")).toBeNull();
    expect(screen.getByText("Two")).toBeTruthy();
    owned.unmount();

    render(<GridOnly data={DATA} columns={columns} />);
    await act(async () => {});
    expect(screen.getByText("One")).toBeTruthy();
    expect(screen.getByText("Two")).toBeTruthy();
  });

  it("lets the URL's cols override a column hidden by default", async () => {
    locate("?cols=genre");
    render(
      <UrlOwnedGrid
        data={DATA}
        columns={columns}
        initiallyHiddenColumns={["genre"]}
      />
    );
    await act(async () => {});
    expect(screen.getByText("Rock")).toBeTruthy();
    expect(screen.getByText("Pop")).toBeTruthy();
  });

  it("shows a column a saved layout has never heard of, unless it starts hidden", async () => {
    locate("?cols=-title&order=title");
    const { rerender } = render(<UrlOwnedGrid data={DATA} columns={columns} />);
    await act(async () => {});
    expect(screen.queryByText("One")).toBeNull();
    expect(screen.getByText("Rock")).toBeTruthy();

    rerender(
      <UrlOwnedGrid
        data={DATA}
        columns={columns}
        initiallyHiddenColumns={["genre"]}
      />
    );
    expect(screen.queryByText("Rock")).toBeNull();
  });

  it("claims the hotkey scope from mount only for the page's table", () => {
    const unclaimed = scopeProbe();
    render(
      <CommandRegistry commands={TABLE_COMMANDS} context={STUB_CONTEXT}>
        <GridOnly data={DATA} columns={columns} />
        <unclaimed.Probe />
      </CommandRegistry>
    );
    expect(unclaimed.scope()).not.toContain("table");

    const claimed = scopeProbe();
    render(
      <CommandRegistry commands={TABLE_COMMANDS} context={STUB_CONTEXT}>
        <GridOnly data={DATA} columns={columns} hotkeys="page" />
        <claimed.Probe />
      </CommandRegistry>
    );
    expect(claimed.scope()).toContain("table");
  });

  it("mirrors the open peek row into the URL only when peek.inUrl is set", async () => {
    const helper = createAppColumnHelper<Row>();
    const withIds = helper.columns([
      idColumn(helper),
      helper.accessor((row) => row.title, { id: "title", header: "Title" }),
    ]);
    const peek = {
      toPeekRow: (row: Row) => ({ id: row.id, title: row.title }),
      href: (row: Row) => `/track/${row.id}`,
      titleField: "title",
    };

    const local = render(
      <GridOnly data={DATA} columns={withIds} entityLabel="track" peek={peek} />
    );
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Peek track 10" }));
    });
    expect(window.location.search).toBe("");
    local.unmount();

    render(
      <GridOnly
        data={DATA}
        columns={withIds}
        entityLabel="track"
        peek={{ ...peek, inUrl: true }}
      />
    );
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Peek track 10" }));
    });
    expect(window.location.search).toBe("?peek=10");
  });

  it("exposes declared actions to editors and withholds them from viewers", () => {
    const action: TableAction<Row> = {
      id: "archive",
      label: "Archive",
      offered: () => true,
      run: async () => ({ ok: true, message: "Archived" }),
    };

    function ActionsProbe() {
      const { actions } = useDataTable<Row>();
      return <p>{actions?.map((a) => a.id).join(",") ?? "no actions"}</p>;
    }

    const renderAs = (role: "editor" | "viewer") =>
      render(
        <ProjectProvider project={{ id: 1, name: "P", role }}>
          <DataTable<Row>
            data={DATA}
            columns={columns}
            actions={[action]}
            deleteKind="track"
          >
            <ActionsProbe />
          </DataTable>
        </ProjectProvider>
      );

    const editor = renderAs("editor");
    expect(screen.getByText("archive")).toBeTruthy();
    editor.unmount();

    renderAs("viewer");
    expect(screen.getByText("no actions")).toBeTruthy();
  });
});
