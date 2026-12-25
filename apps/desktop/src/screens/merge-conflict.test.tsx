import { afterEach, describe, expect, test } from "bun:test";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";

import type { MergeConflictSnapshot } from "../ipc";
import { Chrome } from "../test-chrome";
import {
  argsOf,
  base,
  mockApp,
  renderScreen,
  signedIn,
  teardown,
} from "../test-support";
import { MergeConflictScreen } from "./merge-conflict";

afterEach(teardown);

const sampleConflict = base.merge!.conflicts[0]!;
const drumsColor = base.latestMeta!.structure!.tracks[0]!.color;

function mergeSnapshot(
  overrides: Partial<MergeConflictSnapshot> = {}
): MergeConflictSnapshot {
  return {
    mode: "merge",
    repo: "/Users/me/Music/science Project",
    set: "science123",
    targetBranch: "main",
    sourceBranch: "alt-mix",
    targetFile: "/Users/me/Music/science Project/science123.als",
    targetOpenInLive: false,
    conflicts: [
      sampleConflict,
      {
        key: "track:AudioTrack:1",
        trackId: 1,
        name: "Drums",
        kind: "audio",
        ours: {
          name: "Drums",
          kind: "audio",
          devices: ["Drum Rack", "Glue Compressor"],
          color: drumsColor,
          deleted: false,
        },
        theirs: {
          name: "Drums",
          kind: "audio",
          devices: [],
          color: drumsColor,
          deleted: true,
        },
      },
    ],
    picks: {},
    step: null,
    ...overrides,
  };
}

describe("MergeConflictScreen", () => {
  test("renders both branches' track names, kinds, device chains, deleted state, and deep diff details", () => {
    const merge = mergeSnapshot();
    mockApp(signedIn({ merge }));
    renderScreen(<MergeConflictScreen merge={merge} />);

    expect(
      screen.getByRole("heading", { name: "Resolve merge conflicts" })
    ).toBeTruthy();
    expect(
      screen.getByText("Merging alt-mix into main in science123.")
    ).toBeTruthy();
    const resolvedStatus = screen.getByText("0 / 2 resolved");
    expect(resolvedStatus.getAttribute("role")).toBe("status");
    expect(resolvedStatus.getAttribute("aria-live")).toBe("polite");
    expect(resolvedStatus.getAttribute("aria-atomic")).toBe("true");

    // Bass conflict card shows both sides' names, branch labels (Ours = main, Theirs = alt-mix),
    // device chains, and deep diff mixer/device details.
    const bassCard = screen
      .getAllByRole("listitem")
      .find((el) => within(el).queryByRole("heading", { name: "Bass" }));
    expect(bassCard).toBeTruthy();
    const card = bassCard!;
    expect(within(card).getByText("Ours").nextElementSibling?.textContent).toBe(
      "main"
    );
    expect(
      within(card).getByText("Theirs").nextElementSibling?.textContent
    ).toBe("alt-mix");
    expect(within(card).getByText("Sub Bass")).toBeTruthy();
    expect(within(card).getByText("Operator \u2192 EQ Eight")).toBeTruthy();
    expect(within(card).getByText("Operator \u2192 Compressor")).toBeTruthy();
    expect(within(card).getByText("-6.0 dB \u2192 -3.5 dB")).toBeTruthy();
    expect(within(card).getByText("-6.0 dB \u2192 -8.0 dB")).toBeTruthy();
    expect(within(card).getByText("EQ Eight")).toBeTruthy();
    expect(within(card).getByText("Compressor")).toBeTruthy();

    // Drums conflict card shows ours device chain and theirs deleted state.
    expect(screen.getByText("Drum Rack \u2192 Glue Compressor")).toBeTruthy();
    expect(screen.getByText("Deleted on this branch")).toBeTruthy();
  });

  test("supports click and keyboard radiogroup picks, updates progress, and gates Complete merge", async () => {
    const initial = mergeSnapshot();
    const calls = mockApp(signedIn({ merge: initial }));
    const { rerender } = renderScreen(<MergeConflictScreen merge={initial} />);

    const completeBtn = screen.getByRole("button", {
      name: "Complete merge",
    }) as HTMLButtonElement;
    expect(completeBtn.disabled).toBe(true);

    // Click "Keep theirs" on Bass.
    const bassGroup = screen.getByRole("radiogroup", {
      name: "Choose version for Bass",
    });
    const bassOurs = within(bassGroup).getByRole("radio", {
      name: "Keep ours",
    });
    const bassTheirs = within(bassGroup).getByRole("radio", {
      name: "Keep theirs",
    });
    expect(bassOurs.getAttribute("aria-checked")).toBe("false");
    expect(bassTheirs.getAttribute("aria-checked")).toBe("false");

    fireEvent.click(bassTheirs);
    await waitFor(() =>
      expect(argsOf(calls, "pick_merge_conflict")).toEqual([
        { key: "track:MidiTrack:2", pick: "theirs" },
      ])
    );

    // Keyboard ArrowRight on Drums "Keep ours" selects "Keep theirs" and moves focus.
    const drumsGroup = screen.getByRole("radiogroup", {
      name: "Choose version for Drums",
    });
    const drumsOurs = within(drumsGroup).getByRole("radio", {
      name: "Keep ours",
    });
    const drumsTheirs = within(drumsGroup).getByRole("radio", {
      name: "Keep theirs",
    });
    fireEvent.keyDown(drumsOurs, { key: "ArrowRight" });
    await waitFor(() =>
      expect(argsOf(calls, "pick_merge_conflict")).toEqual([
        { key: "track:MidiTrack:2", pick: "theirs" },
        { key: "track:AudioTrack:1", pick: "theirs" },
      ])
    );
    expect(document.activeElement).toBe(drumsTheirs);

    // Once snapshot carries picks for all conflicts, progress shows 2 / 2 resolved and Complete merge enables.
    const resolved = mergeSnapshot({
      picks: {
        "track:MidiTrack:2": "theirs",
        "track:AudioTrack:1": "ours",
      },
    });
    rerender(
      <Chrome nav="home">
        <MergeConflictScreen merge={resolved} />
      </Chrome>
    );
    const updatedStatus = screen.getByText("2 / 2 resolved");
    expect(updatedStatus.getAttribute("role")).toBe("status");
    expect(updatedStatus.getAttribute("aria-live")).toBe("polite");
    expect(updatedStatus.getAttribute("aria-atomic")).toBe("true");
    expect(
      (
        screen.getByRole("button", {
          name: "Complete merge",
        }) as HTMLButtonElement
      ).disabled
    ).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Complete merge" }));
    await waitFor(() =>
      expect(argsOf(calls, "continue_merge")).toHaveLength(1)
    );
  });

  test("shows Live-open waiting banner, disables Complete/Continue until Live closes, and handles rebase + abort", async () => {
    const rebaseOpen = mergeSnapshot({
      mode: "rebase",
      targetBranch: "alt-mix",
      sourceBranch: "main",
      targetOpenInLive: true,
      conflicts: [sampleConflict],
      picks: { "track:MidiTrack:2": "ours" },
      step: { current: 1, total: 2 },
    });
    const calls = mockApp(signedIn({ merge: rebaseOpen }));
    const { rerender } = renderScreen(
      <MergeConflictScreen merge={rebaseOpen} />
    );

    expect(
      screen.getByRole("heading", { name: "Resolve rebase conflicts" })
    ).toBeTruthy();
    expect(screen.getByText("Step 1/2")).toBeTruthy();
    expect(screen.getByText("1 / 1 resolved")).toBeTruthy();
    // In rebase mode, `ours` is the onto branch (`main`) and `theirs` is the replayed commit (`alt-mix`).
    const rebaseOurs = screen
      .getAllByText("Ours")
      .find((el) => el.nextElementSibling !== null);
    const rebaseTheirs = screen
      .getAllByText("Theirs")
      .find((el) => el.nextElementSibling !== null);
    expect(rebaseOurs?.nextElementSibling?.textContent).toBe("main");
    expect(rebaseTheirs?.nextElementSibling?.textContent).toBe("alt-mix");

    const banner = screen
      .getAllByRole("status")
      .find((el) =>
        el.textContent?.includes("Close science123 in Ableton Live")
      );
    expect(banner?.textContent).toBe(
      "Close science123 in Ableton Live to complete — updates automatically"
    );
    const continueBtn = screen.getByRole("button", {
      name: "Continue rebase",
    }) as HTMLButtonElement;
    expect(continueBtn.disabled).toBe(true);

    // As soon as Live closes the set, banner disappears and Continue rebase enables automatically.
    rerender(
      <Chrome nav="home">
        <MergeConflictScreen
          merge={{ ...rebaseOpen, targetOpenInLive: false }}
        />
      </Chrome>
    );
    expect(screen.queryByText(/Close science123 in Ableton Live/)).toBeNull();
    expect(screen.getAllByRole("status")).toHaveLength(1);
    expect(
      (
        screen.getByRole("button", {
          name: "Continue rebase",
        }) as HTMLButtonElement
      ).disabled
    ).toBe(false);

    // Clicking Abort requires confirmation before calling abort_merge and moves focus to Cancel.
    fireEvent.click(screen.getByRole("button", { name: "Abort" }));
    expect(argsOf(calls, "abort_merge")).toHaveLength(0);
    expect(screen.getByText("Discard picks and abort rebase?")).toBeTruthy();
    const cancelBtn = screen.getByRole("button", { name: "Cancel" });
    expect(document.activeElement).toBe(cancelBtn);

    fireEvent.click(cancelBtn);
    expect(argsOf(calls, "abort_merge")).toHaveLength(0);
    const abortBtn = screen.getByRole("button", { name: "Abort" });
    expect(abortBtn).toBeTruthy();
    expect(document.activeElement).toBe(abortBtn);

    fireEvent.click(screen.getByRole("button", { name: "Abort" }));
    fireEvent.click(screen.getByRole("button", { name: "Abort rebase" }));
    await waitFor(() => expect(argsOf(calls, "abort_merge")).toHaveLength(1));
  });

  test("surfaces continue and abort refusals cleanly via alert", async () => {
    const resolved = mergeSnapshot({
      conflicts: [sampleConflict],
      picks: { "track:MidiTrack:2": "ours" },
    });
    mockApp(signedIn({ merge: resolved }), (command) => {
      if (command === "continue_merge") {
        throw "Close science123.als in Ableton Live before completing the merge.";
      }
    });
    renderScreen(<MergeConflictScreen merge={resolved} />);

    fireEvent.click(screen.getByRole("button", { name: "Complete merge" }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Close science123.als in Ableton Live before completing the merge."
    );
  });

  test("applies focus-visible:focus-ring-inset to Keep ours and Keep theirs radios", () => {
    const merge = mergeSnapshot({
      conflicts: [sampleConflict],
      picks: { "track:MidiTrack:2": "ours" },
    });
    mockApp(signedIn({ merge }));
    renderScreen(<MergeConflictScreen merge={merge} />);

    const ours = screen.getByRole("radio", { name: "Keep ours" });
    const theirs = screen.getByRole("radio", { name: "Keep theirs" });

    expect(ours.className).toContain("focus-visible:focus-ring-inset");
    expect(ours.className).not.toContain("focus-visible:outline-art");
    expect(theirs.className).toContain("focus-visible:focus-ring-inset");
    expect(theirs.className).not.toContain("focus-visible:outline-art");
  });
});
