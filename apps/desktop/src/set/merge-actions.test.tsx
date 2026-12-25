import { afterEach, describe, expect, test } from "bun:test";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";

import type { BranchRow, OpenSet } from "../ipc";
import {
  argsOf,
  base,
  mockApp,
  renderScreen,
  signedIn,
  teardown,
} from "../test-support";
import { BranchPicker } from "./branch-picker";
import { MergeActions } from "./merge-actions";

afterEach(teardown);

const open = base.open as OpenSet;
const twoBranches: BranchRow[] = [
  {
    name: "main",
    file: "/Users/me/Music/science Project/science123.als",
    saveCount: 2,
    workingChanged: false,
  },
  {
    name: "alt-mix",
    file: "/Users/me/Music/science Project/science123 @alt-mix.als",
    saveCount: 3,
    workingChanged: false,
  },
  {
    name: "dub-mix",
    file: "/Users/me/Music/science Project/science123 @dub-mix.als",
    saveCount: 1,
    workingChanged: true,
  },
];

describe("MergeActions", () => {
  test("renders nothing when no other branch exists or open branch is null", () => {
    mockApp(signedIn());
    const single = renderScreen(
      <MergeActions open={open} branches={[twoBranches[0]!]} live={false} />
    );
    expect(screen.queryByRole("button", { name: "Merge" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Rebase" })).toBeNull();
    single.unmount();

    renderScreen(
      <MergeActions
        open={{ ...open, branch: null }}
        branches={twoBranches}
        live={false}
      />
    );
    expect(screen.queryByRole("button", { name: "Merge" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Rebase" })).toBeNull();
  });

  test("exposes a named group wrapping Merge and Rebase buttons", () => {
    mockApp(signedIn({ live: false }));
    renderScreen(
      <MergeActions open={open} branches={twoBranches} live={false} />
    );

    const group = screen.getByRole("group", {
      name: "Branch merge and rebase",
    });
    expect(within(group).getByRole("button", { name: "Merge" })).toBeTruthy();
    expect(within(group).getByRole("button", { name: "Rebase" })).toBeTruthy();
  });

  test("triggers start_merge via keyboard navigation and start_rebase via click", async () => {
    const calls = mockApp(signedIn({ live: false }));
    renderScreen(
      <MergeActions open={open} branches={twoBranches} live={false} />
    );

    const mergeBtn = screen.getByRole("button", { name: "Merge" });
    const rebaseBtn = screen.getByRole("button", { name: "Rebase" });
    expect(mergeBtn.className).toContain("min-h-6");
    expect(mergeBtn.className).toContain("focus-visible:focus-ring");
    expect(mergeBtn.className).not.toContain("focus-visible:outline-art");
    expect(rebaseBtn.className).toContain("min-h-6");
    expect(rebaseBtn.className).toContain("focus-visible:focus-ring");
    expect(rebaseBtn.className).not.toContain("focus-visible:outline-art");
    expect(mergeBtn.parentElement?.className).toContain("gap-1");
    fireEvent.keyDown(mergeBtn, { key: "ArrowDown" });

    const mergeList = await screen.findByRole("listbox", {
      name: "Branches to merge into main",
    });
    const mergeOptions = within(mergeList).getAllByRole("option");
    expect(mergeOptions.map((opt) => opt.textContent)).toEqual([
      "alt-mix",
      "dub-mixUncommitted changes",
    ]);
    const dubDot = mergeOptions[1]!.querySelector(
      '[title="Uncommitted changes"]'
    );
    expect(dubDot?.getAttribute("aria-hidden")).toBe("true");
    expect(
      within(mergeOptions[1]!).getByText("Uncommitted changes").className
    ).toContain("sr-only");

    // ArrowDown moves to dub-mix, Enter runs start_merge and closes popover.
    fireEvent.keyDown(mergeList, { key: "ArrowDown" });
    fireEvent.keyDown(mergeList, { key: "Enter" });
    await waitFor(() =>
      expect(argsOf(calls, "start_merge")).toEqual([{ branch: "dub-mix" }])
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("listbox", { name: "Branches to merge into main" })
      ).toBeNull()
    );

    // Click Rebase -> pick alt-mix -> invokes start_rebase.
    fireEvent.click(screen.getByRole("button", { name: "Rebase" }));
    const rebaseList = await screen.findByRole("listbox", {
      name: "Branches to rebase main onto",
    });
    fireEvent.click(
      within(rebaseList).getByRole("option", { name: "alt-mix" })
    );
    await waitFor(() =>
      expect(argsOf(calls, "start_rebase")).toEqual([{ branch: "alt-mix" }])
    );
  });

  test("shows Live-open hint, uncommitted hint, and surfaces backend refusals inline", async () => {
    mockApp(signedIn({ live: true }), (command) => {
      if (command === "start_merge") {
        throw "Close science123.als in Ableton Live before merging.";
      }
    });
    const first = renderScreen(
      <MergeActions open={open} branches={twoBranches} live />
    );

    fireEvent.click(screen.getByRole("button", { name: "Merge" }));
    expect(
      await screen.findByText("Close this set in Live to merge.")
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("option", { name: "alt-mix" }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Close science123.als in Ableton Live before merging."
    );
    first.unmount();

    mockApp(signedIn({ live: false }));
    renderScreen(
      <MergeActions
        open={open}
        branches={twoBranches}
        live={false}
        hasUncommitted
      />
    );
    fireEvent.click(screen.getByRole("button", { name: "Rebase" }));
    expect(
      await screen.findByText("Commit your changes on main first.")
    ).toBeTruthy();
  });

  test("BranchPicker exposes sr-only text alternative for uncommitted changes dots", async () => {
    mockApp(signedIn({ live: false }));
    renderScreen(
      <BranchPicker
        open={open}
        branches={twoBranches}
        live={false}
        hasArtwork={false}
      />
    );

    const branchBtn = screen.getByRole("button", { name: "Branch main" });
    expect(branchBtn.className).toContain("focus-visible:focus-ring");
    expect(branchBtn.className).not.toContain("focus-visible:outline-art");
    fireEvent.click(branchBtn);
    const listbox = await screen.findByRole("listbox", { name: "Branches" });
    const options = within(listbox).getAllByRole("option");
    const dubOption = options.find((opt) =>
      opt.textContent?.includes("dub-mix")
    );
    expect(dubOption).toBeTruthy();
    const dot = dubOption!.querySelector('[title="Uncommitted changes"]');
    expect(dot?.getAttribute("aria-hidden")).toBe("true");
    expect(
      within(dubOption!).getByText("Uncommitted changes").className
    ).toContain("sr-only");
  });
});
