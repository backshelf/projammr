import { afterEach, describe, expect, test } from "bun:test";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";

import {
  argsOf,
  mockBackfillApp,
  mother,
  renderWindow,
  runView,
  teardown,
} from "./test-support";
import { WindowOf } from "./test-window";

afterEach(teardown);

const list = (): HTMLElement =>
  screen.getByRole("listbox", { name: "Folders in the run" });
const row = (name: string): HTMLElement =>
  within(list())
    .getAllByRole("option")
    .find((entry) => entry.textContent?.startsWith(name))!;

describe("Bring in", () => {
  test("displays folder states, progress figures, and footer count with single-tab-stop listbox", () => {
    const view = runView();
    mockBackfillApp(view);
    renderWindow(view);

    expect(screen.queryAllByRole("checkbox", { hidden: true })).toEqual([]);
    expect(document.activeElement).toBe(list());
    expect(row("science").textContent).toBe("science1 of 3 sets");
    expect(row("halogen").textContent).toBe("halogen3.1 of 8.4 GB");
    expect(row("orbit").textContent).toBe("orbitDone");
    expect(screen.getByText("1 of 2 folders done")).toBeTruthy();
    expect(
      screen.getByRole("progressbar", { name: "science progress" })
    ).toBeTruthy();
  });

  test("switches folders, jumps to active folder, and retries failed folders", async () => {
    const drift = mother.folders[4]!;
    const failedView = runView({
      chosen: { ...mother.chosen!, folder: drift.path, name: drift.name },
    });
    const calls = mockBackfillApp(failedView);
    renderWindow(failedView);

    expect(
      within(screen.getByRole("alert")).getByText(
        "projammr.example refused the push: Storage is full."
      )
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    fireEvent.click(screen.getByRole("button", { name: "Jump to active" }));
    fireEvent.click(row("halogen"));

    await waitFor(() => {
      expect(argsOf(calls, "backfill_retry")).toEqual([{ folder: drift.path }]);
      expect(argsOf(calls, "backfill_choose")).toEqual([
        { folder: mother.folders[0]!.path },
        { folder: mother.folders[1]!.path },
      ]);
    });
  });

  test("supports Pause and Resume, and blocks Back/Esc/⌘[/⌘↩ mid-run", async () => {
    const calls = mockBackfillApp(runView());
    renderWindow(runView());

    expect(screen.queryByRole("button", { name: "Back" })).toBeNull();
    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.keyDown(window, { key: "[", metaKey: true });
    fireEvent.keyDown(window, { key: "Enter", metaKey: true });
    expect(calls).toEqual([]);

    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    await waitFor(() =>
      expect(argsOf(calls, "backfill_pause")).toHaveLength(1)
    );

    await teardown();
    const paused = runView({
      run: { ...mother.run!, running: false, paused: true },
    });
    const resumeCalls = mockBackfillApp(paused);
    renderWindow(paused);
    fireEvent.click(screen.getByRole("button", { name: "Resume" }));
    await waitFor(() =>
      expect(argsOf(resumeCalls, "backfill_resume")).toHaveLength(1)
    );
  });

  test("live region announces folder completions and failures while staying quiet on counts", () => {
    const view = runView();
    mockBackfillApp(view);
    const { rerender } = renderWindow(view);
    const region = (): string =>
      screen
        .getAllByRole("status")
        .find((node) => node.classList.contains("sr-only"))!.textContent ?? "";
    expect(region()).toBe("");

    const counted = {
      ...view,
      folders: view.folders.map((f, i) =>
        i === 0
          ? { ...f, state: { state: "committing" as const, done: 2, of: 3 } }
          : f
      ),
    };
    rerender(<WindowOf view={counted} />);
    expect(region()).toBe("");

    const finished = {
      ...counted,
      folders: counted.folders.map((f, i) =>
        i === 0 ? { ...f, state: { state: "done" as const } } : f
      ),
    };
    rerender(<WindowOf view={finished} />);
    expect(region()).toBe("science Project: done");

    const failed = {
      ...finished,
      folders: finished.folders.map((f, i) =>
        i === 1
          ? {
              ...f,
              state: { state: "failed" as const, reason: "Storage is full." },
            }
          : f
      ),
    };
    rerender(<WindowOf view={failed} />);
    expect(region()).toBe("halogen Project: failed. Storage is full.");
  });
});
