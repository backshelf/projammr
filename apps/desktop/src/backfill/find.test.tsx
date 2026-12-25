import { afterEach, describe, expect, test } from "bun:test";
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";

import type { BackfillChosen, BackfillView } from "../backfill-ipc";
import {
  argsOf,
  findView,
  folder,
  mockBackfillApp,
  mother,
  renderWindow,
  teardown,
} from "./test-support";

afterEach(teardown);

const ROOT = "/Users/me/Music/Ableton";
const SCIENCE = folder("science", { sets: 8, bytes: 2469606195 });
const HALOGEN = folder("halogen", { sets: 1, bytes: 83886080 });
const OLD = folder("old", { already: true });

const SETS: BackfillChosen = {
  ...mother.chosen!,
  folder: SCIENCE.path,
  name: SCIENCE.name,
  project: null,
  tracks: [],
  sessions: [],
  sets: [
    {
      file: `${SCIENCE.path}/science123.als`,
      name: "science123",
      setId: null,
      copies: 4,
      saves: null,
      doubt: null,
      target: null,
      matched: null,
    },
  ],
};

function found(): BackfillView {
  return findView({
    roots: [ROOT],
    folders: [SCIENCE, HALOGEN, OLD],
    chosen: SETS,
  });
}

const list = (): HTMLElement =>
  screen.getByRole("listbox", { name: "Folders found" });
const press = (
  el: HTMLElement,
  key: string,
  init: KeyboardEventInit = {}
): boolean => fireEvent.keyDown(el, { key, ...init });

describe("Find", () => {
  test("focuses Choose folders when empty, adds/removes roots via button and ⌘O, and surfaces picker failures", async () => {
    const calls = mockBackfillApp(findView(), (command) =>
      command === "plugin:dialog|open" ? [ROOT] : undefined
    );
    renderWindow(findView());

    const chooseBtn = screen.getByRole("button", {
      name: "Choose folders…",
    }) as HTMLButtonElement;
    expect(document.activeElement).toBe(chooseBtn);
    expect(
      (screen.getByRole("button", { name: "Next" }) as HTMLButtonElement)
        .disabled
    ).toBe(true);

    await act(async () => {
      fireEvent.click(chooseBtn);
    });
    expect(argsOf(calls, "backfill_roots")).toEqual([{ roots: [ROOT] }]);
    await act(async () => {
      fireEvent.keyDown(window, { key: "o", metaKey: true });
    });
    expect(argsOf(calls, "backfill_roots")).toHaveLength(2);

    await teardown();
    mockBackfillApp(findView(), (command) => {
      if (command === "plugin:dialog|open")
        throw "The folder picker couldn't open.";
      return undefined;
    });
    renderWindow(findView());
    fireEvent.click(screen.getByRole("button", { name: "Choose folders…" }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "The folder picker couldn't open."
    );

    await teardown();
    const removeCalls = mockBackfillApp(found());
    renderWindow(found());
    fireEvent.click(screen.getByRole("button", { name: `Remove ${ROOT}` }));
    await waitFor(() =>
      expect(argsOf(removeCalls, "backfill_roots")).toEqual([{ roots: [] }])
    );
  });

  test("handles searching, empty results, and all-already-in-dit states", async () => {
    mockBackfillApp(
      findView({
        roots: [ROOT],
        searching: true,
        folders: [SCIENCE, HALOGEN],
        chosen: SETS,
      })
    );
    renderWindow(
      findView({
        roots: [ROOT],
        searching: true,
        folders: [SCIENCE, HALOGEN],
        chosen: SETS,
      })
    );
    expect(screen.getByText("Searching… 2 projects so far")).toBeTruthy();

    await teardown();
    mockBackfillApp(findView({ roots: [ROOT] }));
    renderWindow(findView({ roots: [ROOT] }));
    expect(
      screen.getByText("No Live projects under these folders.")
    ).toBeTruthy();

    await teardown();
    const allOld = findView({ roots: [ROOT], folders: [OLD], chosen: null });
    mockBackfillApp(allOld);
    renderWindow(allOld);
    expect(screen.getByText("Everything here is already in dit.")).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "Next" }) as HTMLButtonElement)
        .disabled
    ).toBe(true);
  });

  test("toggles tickable folders via Space, Untick/Tick all, and filter; disables already-in-dit folders", async () => {
    const calls = mockBackfillApp(found());
    renderWindow(found());

    const [science, halogen, old] = within(list()).getAllByRole("option");
    expect(science!.getAttribute("aria-selected")).toBe("true");
    expect(halogen!.getAttribute("aria-selected")).toBe("true");
    expect(old!.getAttribute("aria-disabled")).toBe("true");

    fireEvent.click(screen.getByRole("button", { name: "Untick all" }));
    expect(
      (screen.getByRole("button", { name: "Next" }) as HTMLButtonElement)
        .disabled
    ).toBe(true);
    press(list(), "Enter");
    fireEvent.keyDown(window, { key: "Enter", metaKey: true });
    expect(argsOf(calls, "backfill_check")).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: "Tick all" }));
    press(list(), " ");
    expect(science!.getAttribute("aria-selected")).toBe("false");
    expect(screen.getByText("1 of 2 ticked")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() =>
      expect(argsOf(calls, "backfill_check")).toEqual([
        { folders: [HALOGEN.path] },
      ])
    );

    const filterStatus = screen
      .getAllByRole("status")
      .find((el) => el.getAttribute("aria-atomic") === "true");
    expect(filterStatus).toBeTruthy();
    expect(filterStatus!.getAttribute("aria-live")).toBe("polite");
    expect(filterStatus!.className).toContain("sr-only");
    expect(filterStatus!.textContent).toBe("");

    fireEvent.change(screen.getByLabelText("Filter folders"), {
      target: { value: "hal" },
    });
    expect(within(list()).getAllByRole("option")).toHaveLength(1);
    expect(filterStatus!.textContent).toBe("");
    fireEvent.change(screen.getByLabelText("Filter folders"), {
      target: { value: "does-not-exist" },
    });
    expect(filterStatus!.textContent).toBe(
      "No folder matches “does-not-exist”."
    );
    expect(filterStatus!.className).not.toContain("sr-only");
  });

  test("navigates list with single tab stop and arrow keys, shows chosen sets, and handles ⌘↩/Esc/errors", async () => {
    const calls = mockBackfillApp(found());
    renderWindow(found());

    expect(list().tabIndex).toBe(0);
    expect(list().getAttribute("aria-activedescendant")).toBe(
      within(list()).getAllByRole("option")[0]!.id
    );
    expect(
      within(screen.getByRole("list", { name: "Sets" })).getByText("4 backups")
    ).toBeTruthy();

    press(list(), "ArrowDown");
    await waitFor(() =>
      expect(argsOf(calls, "backfill_choose")).toEqual([
        { folder: HALOGEN.path },
      ])
    );

    await act(async () => {
      fireEvent.keyDown(window, { key: "Enter", metaKey: true });
    });
    expect(argsOf(calls, "backfill_check")).toEqual([
      { folders: [SCIENCE.path, HALOGEN.path] },
    ]);

    await act(async () => {
      fireEvent.keyDown(window, { key: "Escape" });
    });
    expect(argsOf(calls, "backfill_close")).toHaveLength(1);

    await teardown();
    mockBackfillApp(found(), (command) => {
      if (command === "backfill_check")
        throw "Not signed in to projammr.example.";
      return undefined;
    });
    renderWindow(found());
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Not signed in to projammr.example."
    );
  });

  test("scopes Tick all / Untick all to filtered rows without changing hidden selections", () => {
    mockBackfillApp(found());
    renderWindow(found());

    // Filter down to halogen only and untick it; science (hidden) must stay ticked.
    const filter = screen.getByLabelText("Filter folders");
    fireEvent.change(filter, { target: { value: "hal" } });
    fireEvent.click(screen.getByRole("button", { name: "Untick all" }));
    expect(screen.getByText("1 of 2 ticked")).toBeTruthy();

    // Clear filter: science is still ticked, halogen is unticked.
    fireEvent.change(filter, { target: { value: "" } });
    const [science, halogen] = within(list()).getAllByRole("option");
    expect(science!.getAttribute("aria-selected")).toBe("true");
    expect(halogen!.getAttribute("aria-selected")).toBe("false");

    // Re-filter to halogen and Tick all -> restores halogen while leaving science ticked.
    fireEvent.change(filter, { target: { value: "hal" } });
    fireEvent.click(screen.getByRole("button", { name: "Tick all" }));
    expect(screen.getByText("2 of 2 ticked")).toBeTruthy();

    // When filter matches no tickable rows, Tick all is disabled.
    fireEvent.change(filter, { target: { value: "old" } });
    expect(
      (screen.getByRole("button", { name: "Tick all" }) as HTMLButtonElement)
        .disabled
    ).toBe(true);
  });
});
