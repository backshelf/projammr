import { afterEach, describe, expect, test } from "bun:test";
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";

import {
  argsOf,
  checkView,
  folder,
  mockBackfillApp,
  mother,
  renderWindow,
  teardown,
} from "./test-support";

afterEach(teardown);

const SCIENCE = mother.folders[0]!.path;
const [matched, unreadable, unrecorded, fresh] = mother.chosen!.sets;

function picker(name: string): HTMLInputElement {
  return screen.getByRole("combobox", { name }) as HTMLInputElement;
}

async function choose(field: HTMLInputElement, option: string): Promise<void> {
  fireEvent.keyDown(field, { key: "ArrowDown" });
  const item = await screen.findByRole("option", { name: option });
  fireEvent.pointerDown(item);
  fireEvent.click(item);
  await waitFor(() =>
    expect(document.querySelector('[data-slot="combobox-content"]')).toBeNull()
  );
}

describe("Check", () => {
  test("shows reading progress with Start disabled, and once checked displays doubts, sync warning, and locked matched tracks", async () => {
    const reading = checkView({
      folders: [
        { ...folder("tide"), state: { state: "reading", read: 12, of: 41 } },
        folder("ember", { state: { state: "checked" } }),
      ],
      storage: null,
      canStart: false,
    });
    mockBackfillApp(reading);
    renderWindow(reading);
    expect(screen.getByText("Reading sets · 12 of 41")).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "Start" }) as HTMLButtonElement)
        .disabled
    ).toBe(true);

    await teardown();
    const view = checkView();
    mockBackfillApp(view);
    renderWindow(view);

    const list = screen.getByRole("listbox", { name: "Folders to bring in" });
    expect(document.activeElement).toBe(list);
    expect(
      within(list)
        .getAllByRole("option")
        .map((o) => o.textContent)
    ).toEqual([
      "science3 sets · 1 couldn't be read · synced by iCloud Drive",
      "halogen3 sets",
    ]);
    expect(picker(`Track for ${matched!.name}`).disabled).toBe(true);
    expect(picker(`Track for ${unreadable!.name}`).disabled).toBe(false);
    expect(
      screen.queryByRole("combobox", { name: `Track for ${unrecorded!.name}` })
    ).toBeNull();
    expect(
      screen.getByText(
        "This folder is synced by iCloud Drive. Two computers sharing one repo will corrupt it."
      )
    ).toBeTruthy();
  });

  test("updates set track/session targets, filters picker options, keeps matched track on New session, and surfaces refusals", async () => {
    const view = checkView();
    const calls = mockBackfillApp(view);
    renderWindow(view);

    await choose(picker(`Track for ${unreadable!.name}`), "Halogen");
    await choose(picker(`Track for ${unreadable!.name}`), "New track: science");
    await choose(
      picker(`Session for ${unreadable!.name}`),
      "Matches 'science old mix'"
    );
    await choose(picker(`Session for ${matched!.name}`), "New session");

    await waitFor(() =>
      expect(argsOf(calls, "backfill_set_target")).toEqual([
        {
          folder: SCIENCE,
          file: unreadable!.file,
          target: { kind: "track", id: 12 },
        },
        {
          folder: SCIENCE,
          file: unreadable!.file,
          target: { kind: "new-track", name: "science" },
        },
        {
          folder: SCIENCE,
          file: unreadable!.file,
          target: { kind: "session", id: 813 },
        },
        {
          folder: SCIENCE,
          file: matched!.file,
          target: { kind: "track", id: 11 },
        },
      ])
    );

    const field = picker(`Session for ${fresh!.name}`);
    fireEvent.keyDown(field, { key: "ArrowDown" });
    await screen.findAllByRole("option");
    fireEvent.change(field, { target: { value: "old" } });
    await waitFor(() =>
      expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual([
        "Matches 'science old mix'",
      ])
    );

    await teardown();
    mockBackfillApp(view, (command) => {
      if (command === "backfill_set_target")
        throw "science123 is matched to another set already.";
      return undefined;
    });
    renderWindow(view);
    await choose(picker(`Track for ${unreadable!.name}`), "Halogen");
    expect((await screen.findByRole("alert")).textContent).toBe(
      "science123 is matched to another set already."
    );
  });

  test("changes folder project and applies project to all folders in one bulk call even when a folder failed check", async () => {
    const view = checkView({
      folders: [
        ...mother.folders,
        folder("broken", {
          state: { state: "failed", reason: "Permission denied" },
        }),
      ],
    });
    const calls = mockBackfillApp(view);
    renderWindow(view);

    await choose(picker("Goes into"), "Collabs");
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Apply to all folders" })
      );
    });

    expect(argsOf(calls, "backfill_set_project")).toEqual([
      { folder: SCIENCE, project: 9 },
    ]);
    expect(argsOf(calls, "backfill_set_all_projects")).toEqual([
      { project: 4 },
    ]);
  });

  test("handles storage quota block, unlimited storage, and unreachable hub retry", async () => {
    const over = checkView({
      storage: { bytes: 15246204518, remaining: 10522669875 },
      canStart: false,
    });
    mockBackfillApp(over);
    renderWindow(over);
    expect(
      (screen.getByRole("button", { name: "Start" }) as HTMLButtonElement)
        .disabled
    ).toBe(true);
    expect(screen.getByText(/14\.2 GB and you have 9\.8 GB left/)).toBeTruthy();

    await teardown();
    const unlimited = checkView({
      storage: { bytes: 15246204518, remaining: null },
    });
    mockBackfillApp(unlimited);
    renderWindow(unlimited);
    expect(
      (screen.getByRole("button", { name: "Start" }) as HTMLButtonElement)
        .disabled
    ).toBe(false);

    await teardown();
    const offline = checkView({
      hubError: "Can't reach projammr.example to check your sessions.",
      canStart: false,
      storage: null,
    });
    const calls = mockBackfillApp(offline);
    renderWindow(offline);
    expect(
      screen
        .queryByRole("combobox", { name: "Goes into" })
        ?.hasAttribute("disabled")
    ).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() =>
      expect(argsOf(calls, "backfill_check")).toEqual([
        { folders: offline.folders.map((entry) => entry.path) },
      ])
    );
  });

  test("handles Start/Back/Esc buttons and keyboard shortcuts, blocking ⌘↩ when canStart is false", async () => {
    const blockedCalls = mockBackfillApp(checkView({ canStart: false }));
    renderWindow(checkView({ canStart: false }));
    fireEvent.keyDown(window, { key: "Enter", metaKey: true });
    expect(argsOf(blockedCalls, "backfill_start")).toEqual([]);

    await teardown();
    const calls = mockBackfillApp(checkView());
    renderWindow(checkView());

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Start" }));
    });
    await act(async () => {
      fireEvent.keyDown(window, { key: "Enter", metaKey: true });
    });
    await act(async () => {
      fireEvent.keyDown(
        screen.getByRole("listbox", { name: "Folders to bring in" }),
        { key: "Enter" }
      );
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Back" }));
    });
    await act(async () => {
      fireEvent.keyDown(window, { key: "[", metaKey: true });
    });
    await act(async () => {
      fireEvent.keyDown(window, { key: "Escape" });
    });

    expect(argsOf(calls, "backfill_start")).toHaveLength(3);
    expect(argsOf(calls, "backfill_back")).toHaveLength(2);
    expect(argsOf(calls, "backfill_close")).toHaveLength(1);

    await teardown();
    mockBackfillApp(checkView());
    renderWindow(checkView(), "windows");
    const backBtn = screen.getByRole("button", { name: "Back" });
    const startBtn = screen.getByRole("button", { name: "Start" });
    expect(backBtn.textContent).toContain("Ctrl+[");
    expect(backBtn.getAttribute("aria-keyshortcuts")).toBe("Control+[");
    expect(startBtn.textContent).toContain("Ctrl+Enter");
    expect(startBtn.getAttribute("aria-keyshortcuts")).toBe("Control+Enter");
  });

  test("keeps every ARIA table row aligned to the 4 columnheaders via aria-colspan", () => {
    const view = checkView();
    mockBackfillApp(view);
    renderWindow(view);

    const table = screen.getByRole("table", { name: "Sets" });
    expect(table.getAttribute("aria-colcount")).toBe("4");
    const headers = within(table).getAllByRole("columnheader");
    expect(headers).toHaveLength(4);

    const dataRows = within(table)
      .getAllByRole("row")
      .filter((row) => within(row).queryAllByRole("cell").length > 0);
    expect(dataRows.length).toBeGreaterThanOrEqual(4);

    for (const row of dataRows) {
      const cells = within(row).getAllByRole("cell");
      const totalSpan = cells.reduce(
        (sum, cell) => sum + Number(cell.getAttribute("aria-colspan") ?? "1"),
        0
      );
      expect(totalSpan).toBe(4);
    }
  });

  test("stacks frame panes, chosen header, footer, and Goes into picker for narrow viewports", () => {
    const view = checkView();
    mockBackfillApp(view);
    renderWindow(view);

    const mainClasses = screen.getByRole("main").className.split(/\s+/);
    expect(mainClasses).toContain("grid-cols-1");
    expect(mainClasses).toContain("overflow-y-auto");
    expect(mainClasses).toContain(
      "sm:grid-cols-[minmax(12rem,18rem)_minmax(0,1fr)]"
    );
    expect(mainClasses).toContain("sm:overflow-y-hidden");

    const foldersSection = screen
      .getByRole("region", { name: "Folders" })
      .className.split(/\s+/);
    expect(foldersSection).toContain("border-b");
    expect(foldersSection).toContain("sm:border-r");
    expect(foldersSection).toContain("sm:border-b-0");
    expect(foldersSection).toContain("sm:overflow-y-auto");
    expect(foldersSection).not.toContain("overflow-y-auto");

    const chosenSection = screen
      .getByRole("region", { name: "Chosen folder" })
      .className.split(/\s+/);
    expect(chosenSection).toContain("sm:overflow-y-auto");
    expect(chosenSection).not.toContain("overflow-y-auto");

    const footerClasses = screen
      .getByRole("contentinfo")
      .className.split(/\s+/);
    expect(footerClasses).toContain("flex-wrap");

    const goesIntoWrapper = screen.getByText("Goes into").parentElement;
    expect(goesIntoWrapper).not.toBeNull();
    const goesIntoClasses = goesIntoWrapper!.className.split(/\s+/);
    expect(goesIntoClasses).toContain("w-full");
    expect(goesIntoClasses).toContain("sm:w-52");
    expect(goesIntoClasses).toContain("sm:shrink-0");
    expect(goesIntoClasses).not.toContain("w-52");

    const chosenHead = goesIntoWrapper!.parentElement;
    expect(chosenHead).not.toBeNull();
    const chosenHeadClasses = chosenHead!.className.split(/\s+/);
    expect(chosenHeadClasses).toContain("flex-col");
    expect(chosenHeadClasses).toContain("sm:flex-row");
  });
});
