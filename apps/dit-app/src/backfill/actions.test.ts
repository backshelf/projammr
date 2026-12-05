import { afterEach, describe, expect, test } from "bun:test";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";

import {
  argsOf,
  checkView,
  findView,
  folder,
  mockBackfillApp,
  mother,
  renderWindow,
  runView,
  teardown,
} from "./test-support";

afterEach(teardown);

describe("useBackfillActions pending lock", () => {
  test("blocks duplicate backfill_start clicks and ⌘↩ presses while in flight and unlocks on settle", async () => {
    let finishStart: () => void = () => undefined;
    const calls = mockBackfillApp(checkView(), (command) => {
      if (command === "backfill_start") {
        return new Promise<void>((resolve) => {
          finishStart = resolve;
        });
      }
      return undefined;
    });
    renderWindow(checkView());

    const startBtn = screen.getByRole("button", {
      name: "Start",
    }) as HTMLButtonElement;
    const backBtn = screen.getByRole("button", {
      name: "Back",
    }) as HTMLButtonElement;

    fireEvent.click(startBtn);
    fireEvent.click(startBtn);
    fireEvent.keyDown(window, { key: "Enter", metaKey: true });
    fireEvent.keyDown(window, { key: "[", metaKey: true });

    expect(argsOf(calls, "backfill_start")).toHaveLength(1);
    expect(argsOf(calls, "backfill_back")).toHaveLength(0);
    await waitFor(() => {
      expect(startBtn.disabled).toBe(true);
      expect(backBtn.disabled).toBe(true);
    });

    await act(async () => {
      finishStart();
    });

    await waitFor(() => {
      expect(startBtn.disabled).toBe(false);
      expect(backBtn.disabled).toBe(false);
    });

    // Once settled, a subsequent shortcut executes normally.
    fireEvent.keyDown(window, { key: "[", metaKey: true });
    await waitFor(() => expect(argsOf(calls, "backfill_back")).toHaveLength(1));
  });

  test("blocks duplicate folder picker / check / retry IPC calls while pending and unlocks after rejection", async () => {
    let rejectCheck: (reason: string) => void = () => undefined;
    const view = findView({
      roots: ["/Users/me/Music/Ableton"],
      folders: [folder("science")],
    });
    const calls = mockBackfillApp(view, (command) => {
      if (command === "backfill_check") {
        return new Promise<void>((_resolve, reject) => {
          rejectCheck = reject;
        });
      }
      return undefined;
    });
    renderWindow(view);

    const nextBtn = screen.getByRole("button", {
      name: "Next",
    }) as HTMLButtonElement;
    const chooseBtn = screen.getByRole("button", {
      name: "Choose folders…",
    }) as HTMLButtonElement;

    fireEvent.click(nextBtn);
    fireEvent.click(chooseBtn);
    fireEvent.keyDown(window, { key: "o", metaKey: true });
    fireEvent.keyDown(window, { key: "Enter", metaKey: true });

    expect(argsOf(calls, "backfill_check")).toHaveLength(1);
    expect(argsOf(calls, "plugin:dialog|open")).toHaveLength(0);
    await waitFor(() => {
      expect(nextBtn.disabled).toBe(true);
      expect(chooseBtn.disabled).toBe(true);
    });

    await act(async () => {
      rejectCheck("Hub unreachable");
    });

    expect((await screen.findByRole("alert")).textContent).toBe(
      "Hub unreachable"
    );
    await waitFor(() => {
      expect(nextBtn.disabled).toBe(false);
      expect(chooseBtn.disabled).toBe(false);
    });

    await teardown();
    let finishRetry: () => void = () => undefined;
    const drift = mother.folders[4]!;
    const failedView = runView({
      chosen: { ...mother.chosen!, folder: drift.path, name: drift.name },
    });
    const retryCalls = mockBackfillApp(failedView, (command) => {
      if (command === "backfill_retry") {
        return new Promise<void>((resolve) => {
          finishRetry = resolve;
        });
      }
      return undefined;
    });
    renderWindow(failedView);

    const retryBtn = screen.getByRole("button", {
      name: "Try again",
    }) as HTMLButtonElement;
    fireEvent.click(retryBtn);
    fireEvent.click(retryBtn);
    expect(argsOf(retryCalls, "backfill_retry")).toHaveLength(1);
    await waitFor(() => expect(retryBtn.disabled).toBe(true));

    await act(async () => {
      finishRetry();
    });
    await waitFor(() => expect(retryBtn.disabled).toBe(false));
  });
});
