import { afterEach, describe, expect, test } from "bun:test";
import { render, fireEvent, screen, waitFor } from "@testing-library/react";
import { emit } from "@tauri-apps/api/event";
import { mockIPC } from "@tauri-apps/api/mocks";
import { MotionProvider } from "@workspace/ui/components/motion-provider";

import { BACKFILL_EVENT } from "../backfill-ipc";
import {
  argsOf,
  checkView,
  findView,
  mockBackfillApp,
  renderWindow,
  runView,
  teardown,
} from "./test-support";
import { createBackfillStore } from "./store";
import { BackfillRoot } from "./window";

afterEach(teardown);

describe("BackfillRoot", () => {
  test("loads get_backfill, follows dit://backfill step pushes, and surfaces IPC failures", async () => {
    mockBackfillApp(findView());
    render(
      <MotionProvider>
        <BackfillRoot store={createBackfillStore()} />
      </MotionProvider>
    );
    const waitingStatus = screen.getByRole("status");
    expect(waitingStatus.textContent).toBe("Waiting for the app…");
    expect(waitingStatus.getAttribute("aria-live")).toBe("polite");
    expect(waitingStatus.getAttribute("aria-atomic")).toBe("true");
    expect(
      await screen.findByText("Choose the folders your Live projects are in.")
    ).toBeTruthy();
    expect(screen.getByRole("main")).toBeTruthy();

    await emit(BACKFILL_EVENT, runView());
    await waitFor(() =>
      expect(
        screen.getByRole("listbox", { name: "Folders in the run" })
      ).toBeTruthy()
    );
    expect(screen.getByRole("main")).toBeTruthy();
    await emit(BACKFILL_EVENT, checkView());
    await waitFor(() =>
      expect(
        screen.getByRole("listbox", { name: "Folders to bring in" })
      ).toBeTruthy()
    );
    expect(screen.getByRole("main")).toBeTruthy();

    await teardown();
    mockIPC(
      () => {
        throw "The app isn't running.";
      },
      { shouldMockEvents: true }
    );
    render(
      <MotionProvider>
        <BackfillRoot store={createBackfillStore()} />
      </MotionProvider>
    );
    const bootAlert = await screen.findByRole("alert");
    expect(bootAlert.textContent).toBe("The app isn't running.");
  });

  test("handles Esc inside open pickers without closing window, allows ⌘↩ from pickers, and scopes step keys", async () => {
    const calls = mockBackfillApp(checkView());
    renderWindow(checkView());

    const field = screen.getByRole("combobox", { name: "Goes into" });
    fireEvent.keyDown(field, { key: "ArrowDown" });
    await waitFor(() =>
      expect(field.getAttribute("aria-expanded")).toBe("true")
    );
    fireEvent.keyDown(field, { key: "Escape" });
    await waitFor(() =>
      expect(field.getAttribute("aria-expanded")).toBe("false")
    );
    expect(argsOf(calls, "backfill_close")).toEqual([]);

    fireEvent.keyDown(field, { key: "Enter", metaKey: true });
    await waitFor(() =>
      expect(argsOf(calls, "backfill_start")).toHaveLength(1)
    );

    await teardown();
    const findCalls = mockBackfillApp(findView({ roots: ["/a"] }));
    renderWindow(findView({ roots: ["/a"] }));
    fireEvent.keyDown(window, { key: "[", metaKey: true });
    expect(argsOf(findCalls, "backfill_back")).toEqual([]);
  });
});
