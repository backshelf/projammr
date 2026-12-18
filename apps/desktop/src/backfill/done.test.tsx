import { afterEach, describe, expect, test } from "bun:test";
import { act, fireEvent, screen } from "@testing-library/react";

import type { BackfillView } from "../backfill-ipc";
import {
  argsOf,
  mockBackfillApp,
  mother,
  renderWindow,
  teardown,
  viewWith,
} from "./test-support";

afterEach(() => {
  document.documentElement.removeAttribute("data-motion");
  return teardown();
});

const DRIFT = mother.folders[4]!;

function doneView(changes: Partial<BackfillView> = {}): BackfillView {
  return viewWith({
    step: "done",
    folders: [{ ...mother.folders[3]!, state: { state: "done" } }, DRIFT],
    summary: {
      firstSave: Date.UTC(2019, 2, 12, 12),
      saves: 3412,
      sets: 266,
      projects: 41,
    },
    sessionsPath: "/project/4/session/all?inDit=false",
    hubError: null,
    error: null,
    ...changes,
  });
}

describe("Done", () => {
  test("displays readout, opens unmatched sessions, retries failures, closes on Done/⌘↩, and ignores Esc", async () => {
    const view = doneView();
    const calls = mockBackfillApp(view);
    renderWindow(view);

    expect(
      screen.getByText(
        "Your history goes back to March 2019: 3,412 saves across 266 sets in 41 projects."
      )
    ).toBeTruthy();
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Done" })
    );

    fireEvent.keyDown(window, { key: "Escape" });
    expect(calls).toEqual([]);

    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Review unmatched sessions" })
      );
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Done" }));
    });
    await act(async () => {
      fireEvent.keyDown(window, { key: "Enter", metaKey: true });
    });

    expect(argsOf(calls, "open_web")).toEqual([
      { path: "/project/4/session/all?inDit=false" },
    ]);
    expect(argsOf(calls, "backfill_retry")).toEqual([{ folder: DRIFT.path }]);
    expect(argsOf(calls, "backfill_close")).toHaveLength(2);
  });

  test("handles all-failed summary and respects reduced motion", async () => {
    const failed = doneView({
      folders: [DRIFT],
      summary: null,
      sessionsPath: null,
    });
    mockBackfillApp(failed);
    renderWindow(failed);

    expect(screen.getByText("Nothing was brought in.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();

    await teardown();
    document.documentElement.setAttribute("data-motion", "reduce");
    mockBackfillApp(doneView());
    renderWindow(doneView());
    expect(document.querySelector("[data-reduced-motion]")).not.toBeNull();
  });
});
