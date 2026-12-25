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

const FORBIDDEN_GIT_JARGON = [
  /\bOurs\b/,
  /\bTheirs\b/,
  /\bKeep ours\b/i,
  /\bKeep theirs\b/i,
  /\bRebasing\b/i,
  /\bAbort rebase\b/i,
];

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
          devices: [
            "Drum Rack",
            "Glue Compressor",
            "Valhalla Supermassive",
            "Utility",
          ],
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
  test("renders stacked full-width version cards with plain music copy, full device chains, and zero Git jargon", () => {
    const merge = mergeSnapshot();
    mockApp(signedIn({ merge }));
    const { container } = renderScreen(<MergeConflictScreen merge={merge} />);

    expect(
      screen.getByRole("heading", { name: "Choose track versions" })
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Back" })).toBeTruthy();
    expect(container.textContent).toContain(
      "Combining changes from alt-mix into main in science123."
    );
    const resolvedStatus = screen.getByText("0 / 2 resolved");
    expect(resolvedStatus.getAttribute("role")).toBe("status");
    expect(resolvedStatus.getAttribute("aria-live")).toBe("polite");
    expect(resolvedStatus.getAttribute("aria-atomic")).toBe("true");

    // No 2-column cramped layout and no Git jargon in user-facing copy.
    expect(container.querySelector(".grid-cols-2")).toBeNull();
    for (const pattern of FORBIDDEN_GIT_JARGON) {
      expect(container.textContent).not.toMatch(pattern);
    }

    // Bass conflict card shows stacked options: Your current version (main) and Incoming version (alt-mix).
    const bassGroup = screen.getByRole("radiogroup", {
      name: "Choose version for Bass",
    });
    const bassRadios = within(bassGroup).getAllByRole("radio");
    expect(bassRadios).toHaveLength(2);
    expect(bassRadios[0]!.textContent).toContain("Your current version");
    expect(bassRadios[0]!.textContent).toContain("main");
    expect(bassRadios[0]!.textContent).toContain("Operator \u2192 EQ Eight");
    expect(bassRadios[0]!.textContent).toContain("-6.0 dB \u2192 -3.5 dB");

    expect(bassRadios[1]!.textContent).toContain("Incoming version");
    expect(bassRadios[1]!.textContent).toContain("alt-mix");
    expect(bassRadios[1]!.textContent).toContain("Sub Bass");
    expect(bassRadios[1]!.textContent).toContain("Operator \u2192 Compressor");
    expect(bassRadios[1]!.textContent).toContain("-6.0 dB \u2192 -8.0 dB");

    // Drums conflict card renders full device chain without truncation and plain-language removed state.
    const chain = screen.getByText(
      "Drum Rack \u2192 Glue Compressor \u2192 Valhalla Supermassive \u2192 Utility"
    );
    expect(chain.className).not.toContain("truncate");
    expect(screen.getByText("Removed in this version")).toBeTruthy();
  });

  test("supports click and keyboard radiogroup picks, updates progress, and gates Apply choices", async () => {
    const initial = mergeSnapshot();
    const calls = mockApp(signedIn({ merge: initial }));
    const { rerender } = renderScreen(<MergeConflictScreen merge={initial} />);

    const applyBtn = screen.getByRole("button", {
      name: "Apply choices",
    }) as HTMLButtonElement;
    expect(applyBtn.disabled).toBe(true);

    // Click Incoming version on Bass -> sends IPC pick "theirs".
    const bassGroup = screen.getByRole("radiogroup", {
      name: "Choose version for Bass",
    });
    const bassCurrent = within(bassGroup).getByRole("radio", {
      name: /Your current version/i,
    });
    const bassIncoming = within(bassGroup).getByRole("radio", {
      name: /Incoming version/i,
    });
    expect(bassCurrent.getAttribute("aria-checked")).toBe("false");
    expect(bassIncoming.getAttribute("aria-checked")).toBe("false");

    fireEvent.click(bassIncoming);
    await waitFor(() =>
      expect(argsOf(calls, "pick_merge_conflict")).toEqual([
        { key: "track:MidiTrack:2", pick: "theirs" },
      ])
    );

    // Keyboard ArrowDown on Drums "Your current version" selects "Incoming version" and moves focus.
    const drumsGroup = screen.getByRole("radiogroup", {
      name: "Choose version for Drums",
    });
    const drumsCurrent = within(drumsGroup).getByRole("radio", {
      name: /Your current version/i,
    });
    const drumsIncoming = within(drumsGroup).getByRole("radio", {
      name: /Incoming version/i,
    });
    fireEvent.keyDown(drumsCurrent, { key: "ArrowDown" });
    await waitFor(() =>
      expect(argsOf(calls, "pick_merge_conflict")).toEqual([
        { key: "track:MidiTrack:2", pick: "theirs" },
        { key: "track:AudioTrack:1", pick: "theirs" },
      ])
    );
    expect(document.activeElement).toBe(drumsIncoming);

    // Once snapshot carries picks for all conflicts, progress shows 2 / 2 resolved and Apply choices enables.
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
    expect(screen.getByText("Selected: alt-mix")).toBeTruthy();
    expect(screen.getByText("Selected: main")).toBeTruthy();
    expect(
      (
        screen.getByRole("button", {
          name: "Apply choices",
        }) as HTMLButtonElement
      ).disabled
    ).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Apply choices" }));
    await waitFor(() =>
      expect(argsOf(calls, "continue_merge")).toHaveLength(1)
    );
  });

  test("normalizes rebase branch roles so Your current version reflects the producer's active branch and maps picks accurately", async () => {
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
    const { container, rerender } = renderScreen(
      <MergeConflictScreen merge={rebaseOpen} />
    );

    expect(
      screen.getByRole("heading", { name: "Choose track versions" })
    ).toBeTruthy();
    expect(container.textContent).toContain(
      "Updating alt-mix with changes from main in science123 \u00b7 Save 1 of 2."
    );
    expect(screen.getByText("Step 1/2")).toBeTruthy();
    expect(screen.getByText("1 / 1 resolved")).toBeTruthy();
    for (const pattern of FORBIDDEN_GIT_JARGON) {
      expect(container.textContent).not.toMatch(pattern);
    }

    // In rebase mode, producer's active branch (alt-mix) is normalized to "Your current version"
    // (backed by conflict.theirs / IPC pick "theirs"), and incoming onto branch (main) is
    // "Incoming version" (backed by conflict.ours / IPC pick "ours").
    const bassGroup = screen.getByRole("radiogroup", {
      name: "Choose version for Bass",
    });
    const [currentRadio, incomingRadio] =
      within(bassGroup).getAllByRole("radio");
    expect(currentRadio!.textContent).toContain("Your current version");
    expect(currentRadio!.textContent).toContain("alt-mix");
    expect(currentRadio!.textContent).toContain("Sub Bass");
    expect(currentRadio!.textContent).toContain("Operator \u2192 Compressor");
    expect(currentRadio!.getAttribute("aria-checked")).toBe("false");

    expect(incomingRadio!.textContent).toContain("Incoming version");
    expect(incomingRadio!.textContent).toContain("main");
    expect(incomingRadio!.textContent).toContain("Operator \u2192 EQ Eight");
    expect(incomingRadio!.getAttribute("aria-checked")).toBe("true");
    expect(screen.getByText("Selected: main")).toBeTruthy();

    // Selecting "Your current version" (alt-mix) during rebase sends IPC pick "theirs".
    fireEvent.click(currentRadio!);
    await waitFor(() =>
      expect(argsOf(calls, "pick_merge_conflict")).toEqual([
        { key: "track:MidiTrack:2", pick: "theirs" },
      ])
    );

    const banner = screen
      .getAllByRole("status")
      .find((el) =>
        el.textContent?.includes("Close science123 in Ableton Live")
      );
    expect(banner?.textContent).toBe(
      "Close science123 in Ableton Live to apply choices."
    );
    const applyBtn = screen.getByRole("button", {
      name: "Apply choices",
    }) as HTMLButtonElement;
    expect(applyBtn.disabled).toBe(true);

    // As soon as Live closes the set, banner disappears and Apply choices enables automatically.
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
          name: "Apply choices",
        }) as HTMLButtonElement
      ).disabled
    ).toBe(false);

    // Clicking Cancel update requires confirmation before calling abort_merge and moves focus to Keep choosing.
    fireEvent.click(screen.getByRole("button", { name: "Cancel update" }));
    expect(argsOf(calls, "abort_merge")).toHaveLength(0);
    expect(screen.getByText("Discard choices and cancel update?")).toBeTruthy();
    const keepChoosingBtn = screen.getByRole("button", {
      name: "Keep choosing",
    });
    expect(document.activeElement).toBe(keepChoosingBtn);

    fireEvent.click(keepChoosingBtn);
    expect(argsOf(calls, "abort_merge")).toHaveLength(0);
    const cancelUpdateBtn = screen.getByRole("button", {
      name: "Cancel update",
    });
    expect(cancelUpdateBtn).toBeTruthy();
    expect(document.activeElement).toBe(cancelUpdateBtn);

    fireEvent.click(cancelUpdateBtn);
    fireEvent.click(screen.getByRole("button", { name: "Yes, cancel update" }));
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

    fireEvent.click(screen.getByRole("button", { name: "Apply choices" }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Close science123.als in Ableton Live before completing the merge."
    );
  });

  test("applies focus-visible:focus-ring-inset to version option radios", () => {
    const merge = mergeSnapshot({
      conflicts: [sampleConflict],
      picks: { "track:MidiTrack:2": "ours" },
    });
    mockApp(signedIn({ merge }));
    renderScreen(<MergeConflictScreen merge={merge} />);

    const current = screen.getByRole("radio", {
      name: /Your current version/i,
    });
    const incoming = screen.getByRole("radio", {
      name: /Incoming version/i,
    });

    expect(current.className).toContain("focus-visible:focus-ring-inset");
    expect(current.className).not.toContain("focus-visible:outline-art");
    expect(incoming.className).toContain("focus-visible:focus-ring-inset");
    expect(incoming.className).not.toContain("focus-visible:outline-art");
  });
});
