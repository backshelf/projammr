import { afterEach, describe, expect, test } from "bun:test";
import { act, fireEvent, screen } from "@testing-library/react";

import type { PendingRestore, RestoreState } from "../ipc";
import {
  argsOf,
  mockApp,
  renderScreen,
  signedIn,
  teardown,
  type Call,
} from "../test-support";
import { Restore } from "./restore";

afterEach(teardown);

const ready: PendingRestore = {
  commitId: 4412,
  message: "added strings",
  set: "science",
  branch: "restore-a1b2c3d",
  repoName: "science Project",
  cloneFolderName: "science Project",
  daw: null,
  projectId: 4,
  needsClone: false,
  problem: null,
};
const idle: RestoreState = { state: "idle" };
const refusal = (name: string): string =>
  `\`${name}\` is not a usable branch name`;

function show(
  pending: PendingRestore,
  restore: RestoreState,
  answer?: (command: string, args: unknown) => unknown,
  home?: string
): Call[] {
  const calls = mockApp(signedIn(), answer);
  renderScreen(<Restore pending={pending} restore={restore} home={home} />);
  return calls;
}

const field = (): HTMLInputElement =>
  screen.getByRole("textbox", { name: "Branch name" });
const alerts = (): (string | null)[] =>
  screen.queryAllByRole("alert").map((alert) => alert.textContent);
async function settle(): Promise<void> {
  await act(async () => {
    await new Promise<void>((resolve) => setImmediate(resolve));
  });
}

describe("Restore", () => {
  test("disables restore during lookup, submits edited branch name when ready, and cancels via Cancel", async () => {
    show({ ...ready, message: null, set: null, branch: null }, idle);
    expect(
      (
        screen.getByRole("button", {
          name: "Restore and open",
        }) as HTMLButtonElement
      ).disabled
    ).toBe(true);
    await teardown();

    const calls = show(ready, idle);
    expect(field().value).toBe("restore-a1b2c3d");
    fireEvent.change(field(), { target: { value: "strings-take-2" } });
    fireEvent.click(screen.getByRole("button", { name: "Restore and open" }));
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await settle();

    expect(argsOf(calls, "restore")).toEqual([
      { commitId: 4412, name: "strings-take-2" },
    ]);
    expect(argsOf(calls, "cancel_restore")).toHaveLength(1);
  });

  test("validates branch name live, ignores stale out-of-order rejections, and surfaces restore refusals", async () => {
    const waiting = new Map<string, () => void>();
    show(ready, idle, (command, args) => {
      if (command === "validate_branch_name") {
        const { name } = args as { name: string };
        if (name === "bad/") {
          return new Promise<void>((_, reject) => {
            waiting.set(name, () => reject(refusal(name)));
          });
        }
        if (name.includes("/")) throw refusal(name);
      }
      if (command === "restore") throw refusal("restore-a1b2c3d");
    });

    fireEvent.change(field(), { target: { value: "x/y" } });
    await settle();
    expect(alerts()).toEqual([refusal("x/y")]);
    expect(field().getAttribute("aria-invalid")).toBe("true");
    expect(
      (
        screen.getByRole("button", {
          name: "Restore and open",
        }) as HTMLButtonElement
      ).disabled
    ).toBe(true);

    fireEvent.change(field(), { target: { value: "bad/" } });
    fireEvent.change(field(), { target: { value: "good" } });
    await settle();
    waiting.get("bad/")?.();
    await settle();
    expect(alerts()).toEqual([]);

    fireEvent.click(screen.getByRole("button", { name: "Restore and open" }));
    await settle();
    expect(alerts()).toEqual([refusal("restore-a1b2c3d")]);
  });

  test("shows fetching/writing progress without the form and warns restore cannot be stopped on Close", async () => {
    show(ready, { state: "fetching", objects: 12 });
    expect(screen.getByRole("status").textContent).toBe(
      "Fetching the commit\u2026 12 objects"
    );
    expect(screen.queryByRole("textbox")).toBeNull();
    await teardown();

    const calls = show(ready, {
      state: "writing",
      file: "science @restore-a1b2.als",
    });
    expect(screen.getByRole("status").textContent).toBe(
      "Writing science @restore-a1b2.als\u2026"
    );
    expect(
      screen.getByText(/can't be stopped once it has started/)
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await settle();
    expect(argsOf(calls, "cancel_restore")).toHaveLength(1);
  });

  test("handles opened (with and without Live note) and unusable link problems", async () => {
    const calls = show(ready, {
      state: "opened",
      file: "science @restore-a1b2.als",
      note: null,
    });
    expect(screen.getByText("Opened in Live")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    await settle();
    expect(argsOf(calls, "cancel_restore")).toHaveLength(1);
    await teardown();

    show(ready, {
      state: "opened",
      file: "science @restore-a1b2.als",
      note: "Live wasn't found.",
    });
    expect(screen.getByText("Live wasn't found.")).toBeTruthy();
    expect(screen.queryByText("Opened in Live")).toBeNull();
    await teardown();

    const probCalls = show(
      {
        commitId: 9,
        message: null,
        set: null,
        branch: null,
        repoName: null,
        cloneFolderName: null,
        daw: null,
        projectId: null,
        needsClone: false,
        problem: "Not tracked by dit on this computer.",
      },
      idle
    );
    expect(alerts()).toEqual(["Not tracked by dit on this computer."]);
    expect(screen.queryByRole("textbox")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await settle();
    expect(argsOf(probCalls, "cancel_restore")).toHaveLength(1);
  });

  test("handles failed restore with suggested free branch name and Rust-derived open-in-DAW conflict wording", async () => {
    const inTheWay: RestoreState = {
      state: "failed",
      message:
        "C:\\Users\\me\\Music\\science Project\\science @restore-a1b2c3d.als already exists.",
      suggestion: "restore-a1b2c3d-2",
      existing:
        "C:\\Users\\me\\Music\\science Project\\science @restore-a1b2c3d.als",
      existingOpenInDaw: true,
    };
    const calls = show(ready, inTheWay);
    await settle();

    expect(alerts()).toEqual([
      "Live has science @restore-a1b2c3d.als open. Restore under another name.",
    ]);
    fireEvent.click(
      screen.getByRole("button", { name: "Use restore-a1b2c3d-2" })
    );
    expect(field().value).toBe("restore-a1b2c3d-2");
    await settle();
    expect(argsOf(calls, "validate_branch_name")).toEqual([
      { name: "restore-a1b2c3d-2" },
    ]);

    fireEvent.click(screen.getByRole("button", { name: "Restore and open" }));
    await settle();
    expect(argsOf(calls, "restore")).toEqual([
      { commitId: 4412, name: "restore-a1b2c3d-2" },
    ]);
  });

  test("prompts for a destination folder when cloning an untracked repo and uses Rust cloneFolderName", async () => {
    const needsClone: PendingRestore = {
      commitId: 5510,
      message: "chorus arrangement",
      set: "canopy",
      branch: "restore-deadbee",
      repoName: "Canopy",
      cloneFolderName: "Canopy Project",
      daw: "ableton",
      projectId: 7,
      needsClone: true,
      problem: null,
    };
    const calls = show(
      needsClone,
      idle,
      (command) => {
        if (command === "plugin:dialog|open") return "/Users/me/Music";
      },
      "/Users/me"
    );

    expect(
      screen.getByText("Choose a folder to clone Canopy into")
    ).toBeTruthy();
    const submit = screen.getByRole("button", {
      name: "Clone and restore",
    }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);

    fireEvent.click(
      screen.getByRole("button", { name: "Choose folder\u2026" })
    );
    await settle();

    expect(screen.getByText("~/Music")).toBeTruthy();
    expect(
      screen.getByText("Clones into Canopy Project and tracks it in dit.")
    ).toBeTruthy();
    expect(submit.disabled).toBe(false);

    fireEvent.click(submit);
    await settle();

    expect(argsOf(calls, "restore")).toEqual([
      {
        commitId: 5510,
        name: "restore-deadbee",
        destination: "/Users/me/Music",
      },
    ]);
    await teardown();

    show(needsClone, { state: "fetching", objects: 5 });
    expect(screen.getByRole("status").textContent).toBe(
      "Cloning and fetching\u2026 5 objects"
    );
  });
});
