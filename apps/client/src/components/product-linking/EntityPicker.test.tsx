import type { ActionError } from "@workspace/api/api";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";

const refresh = mock();

mock.module("next/navigation", () => ({
  useRouter: () => ({ refresh }),
}));

const { LinkPickerDialog } = await import("./LinkPickerDialog");
const { EntityPicker } = await import("./EntityPicker");

afterEach(() => {
  cleanup();
  refresh.mockClear();
});

type Row = { id: number; title: string };

const row: Row = { id: 1, title: "Kickdrum" };

const renderDialog = (link: (item: Row) => Promise<Row | ActionError>) =>
  render(
    <LinkPickerDialog
      open
      onOpenChange={() => {}}
      title="Link a row"
      description="Pick one."
      load={async () => ({ items: [row] })}
      matches={(item, q) => item.title.toLowerCase().includes(q)}
      renderRow={(item) => <span>{item.title}</span>}
      placeholder="Search…"
      emptyLabel="Nothing to link."
      link={link}
      linkedLabel={(item) => `Linked "${item.title}"`}
    />
  );

describe("EntityPicker / LinkPickerDialog refresh", () => {
  it("a successful pick asks the router for no refresh of its own", async () => {
    const link = mock(async (item: Row) => item);
    renderDialog(link);

    const button = await screen.findByRole("button", { name: row.title });
    fireEvent.click(button);

    await waitFor(() => expect(link).toHaveBeenCalledTimes(1));
    expect(refresh).toHaveBeenCalledTimes(0);
  });

  it("a failed pick refreshes nothing", async () => {
    const link = mock(async () => ({ error: "Failed to link" }) as ActionError);
    renderDialog(link);

    const button = await screen.findByRole("button", { name: row.title });
    fireEvent.click(button);

    await waitFor(() => expect(link).toHaveBeenCalledTimes(1));
    expect(refresh).toHaveBeenCalledTimes(0);
  });
});

describe("EntityPicker singleSelect and resetKey", () => {
  const rows: Row[] = [
    { id: 1, title: "Alpha" },
    { id: 2, title: "Beta" },
  ];

  it("replaces the linked row in singleSelect mode and clears linked badges when resetKey changes", async () => {
    const onPick = mock(async () => true);
    const load = mock(async () => ({ items: rows, linkedIds: [1] }));

    const view = render(
      <EntityPicker
        load={load}
        matches={(item, q) => item.title.toLowerCase().includes(q)}
        renderRow={(item) => <span>{item.title}</span>}
        placeholder="Search…"
        emptyLabel="Empty"
        singleSelect
        resetKey="type-a"
        onPick={onPick}
      />
    );

    const betaBtn = (await screen.findByText("Beta")).closest(
      "button"
    ) as HTMLButtonElement;
    const alphaBtn = screen
      .getByText("Alpha")
      .closest("button") as HTMLButtonElement;
    expect(alphaBtn.disabled).toBe(true);
    expect(betaBtn.disabled).toBe(false);

    fireEvent.click(betaBtn);
    await waitFor(() => {
      expect(betaBtn.disabled).toBe(true);
    });
    // Single-target pick unmarks Alpha so only Beta is marked linked.
    expect(alphaBtn.disabled).toBe(false);

    // Switching resetKey clears transient linked marks.
    view.rerender(
      <EntityPicker
        load={load}
        matches={(item, q) => item.title.toLowerCase().includes(q)}
        renderRow={(item) => <span>{item.title}</span>}
        placeholder="Search…"
        emptyLabel="Empty"
        singleSelect
        resetKey="type-b"
        onPick={onPick}
      />
    );

    expect(
      (screen.getByText("Beta").closest("button") as HTMLButtonElement).disabled
    ).toBe(false);
  });
});

describe("EntityPicker load errors and retry", () => {
  it("renders InlineLoadError instead of emptyLabel on ActionError and recovers on Try again", async () => {
    const load = mock<() => Promise<{ items: Row[] } | ActionError>>()
      .mockResolvedValueOnce({ error: "Failed to load tracks." })
      .mockResolvedValueOnce({ items: [row] });

    render(
      <EntityPicker
        load={load}
        matches={(item, q) => item.title.toLowerCase().includes(q)}
        renderRow={(item) => <span>{item.title}</span>}
        placeholder="Search…"
        emptyLabel="No tracks yet. Create one first."
        onPick={async () => true}
      />
    );

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Failed to load tracks.");
    expect(screen.queryByText("No tracks yet. Create one first.")).toBeNull();
    expect(screen.queryByRole("status", { name: "Loading" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("button", { name: row.title })).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("renders InlineLoadError instead of an endless spinner when load rejects and recovers on Try again", async () => {
    const load = mock<() => Promise<{ items: Row[] } | ActionError>>()
      .mockRejectedValueOnce(new Error("Connection lost"))
      .mockResolvedValueOnce({ items: [row] });

    render(
      <EntityPicker
        load={load}
        matches={(item, q) => item.title.toLowerCase().includes(q)}
        renderRow={(item) => <span>{item.title}</span>}
        placeholder="Search…"
        emptyLabel="Nothing here."
        onPick={async () => true}
      />
    );

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Connection lost");
    expect(screen.queryByText("Nothing here.")).toBeNull();
    expect(screen.queryByRole("status", { name: "Loading" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    const searchInput = await screen.findByPlaceholderText("Search…");
    expect(searchInput).toBeTruthy();
    expect(screen.getByRole("button", { name: row.title })).toBeTruthy();
    expect(load).toHaveBeenCalledTimes(2);
  });
});
