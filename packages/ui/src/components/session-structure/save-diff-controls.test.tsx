import type { SaveMeta, SessionTrack } from "@workspace/api/api";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import { changedTrackCount, diffSave } from "@workspace/session-diff";
import type { ReactNode } from "react";
import { SaveDiffCard } from "./save-diff-card";
import {
  SaveDiffControls,
  type SaveDiffMode,
  SaveDiffModeSwitch,
  SaveDiffStepper,
} from "./save-diff-controls";

const scrollIntoView = mock<(options?: ScrollIntoViewOptions) => void>();

beforeEach(() => {
  scrollIntoView.mockClear();
  Element.prototype.scrollIntoView = scrollIntoView;
});

afterEach(cleanup);

const track = (
  name: string,
  over: Partial<SessionTrack> = {}
): SessionTrack => ({ kind: "audio", name, devices: [], ...over });

const meta = (tracks: SessionTrack[]): SaveMeta => ({
  tempo: "124",
  timeSignature: "4/4",
  rootNote: null,
  scale: null,
  tracksCount: null,
  scenesCount: null,
  dawVersion: null,
  samplePaths: null,
  structure: { tracks, clips: { audio: 0, midi: 0 } },
});

const DRUMS = [
  track("DRUMS", { kind: "group", id: 1 }),
  ...Array.from({ length: 10 }, (_, i) =>
    track(`Hit ${i}`, { id: 10 + i, groupId: 1 })
  ),
];
const BEFORE = meta([...DRUMS, track("Lead", { devices: ["EQ Eight"] })]);
const AFTER = meta([
  ...DRUMS,
  track("Lead", { devices: ["EQ Eight", "Saturator"] }),
  track("Pad"),
]);

function renderCard(
  diff = diffSave(BEFORE, AFTER, ["structure"]),
  extra?: ReactNode,
  defaultMode: SaveDiffMode = "whole"
) {
  return render(
    <SaveDiffControls
      changes={changedTrackCount(diff.structure)}
      defaultMode={defaultMode}
    >
      <SaveDiffCard
        diff={diff}
        saves={{
          before: { at: "2026-06-14T18:32:00Z" },
          after: { at: "2026-06-14T21:05:00Z" },
        }}
        asOf={new Date("2026-06-20T12:00:00Z")}
        timeZone="UTC"
        actions={
          <>
            <SaveDiffModeSwitch />
            <SaveDiffStepper />
            {extra}
          </>
        }
      />
    </SaveDiffControls>
  );
}

const wrapper = (container: HTMLElement) =>
  container.querySelector<HTMLElement>(".group\\/save-diff")!;
const row = (container: HTMLElement, index: number) =>
  container.querySelector<HTMLElement>(`[data-diff-row="${index}"]`)!;
const bar = (container: HTMLElement, index: number) =>
  container.querySelector<HTMLElement>(`[data-diff-bar="${index}"]`)!;

const LEAD = 11;
const PAD = 12;

describe("SaveDiffControls", () => {
  it("toggles whole/changes mode and hides controls (forcing whole mode) when no tracks changed", () => {
    const { container } = renderCard();
    expect(wrapper(container).dataset.mode).toBe("whole");
    fireEvent.click(screen.getByRole("button", { name: "Changes" }));
    expect(wrapper(container).dataset.mode).toBe("changes");
    cleanup();

    const unchanged = renderCard(
      diffSave(BEFORE, BEFORE, ["structure"]),
      undefined,
      "changes"
    );
    expect(wrapper(unchanged.container).dataset.mode).toBe("whole");
    expect(screen.queryByRole("button", { name: "Changes" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Next change" })).toBeNull();
  });

  it("steps through changed tracks via buttons and ]/[ keys while ignoring text inputs", () => {
    const { container } = renderCard(undefined, <input aria-label="Filter" />);
    const next = screen.getByRole("button", { name: "Next change" });

    fireEvent.click(next);
    expect(screen.getByText("1 of 2")).toBeTruthy();
    expect(row(container, LEAD).hasAttribute("data-hot")).toBe(true);
    expect(bar(container, LEAD).hasAttribute("data-hot")).toBe(true);

    fireEvent.keyDown(next, { key: "]" });
    expect(screen.getByText("2 of 2")).toBeTruthy();
    expect(row(container, PAD).hasAttribute("data-hot")).toBe(true);

    fireEvent.keyDown(next, { key: "]" });
    expect(screen.getByText("1 of 2")).toBeTruthy();

    fireEvent.keyDown(next, { key: "[" });
    expect(screen.getByText("2 of 2")).toBeTruthy();
    expect(scrollIntoView).toHaveBeenCalled();

    fireEvent.keyDown(screen.getByRole("textbox", { name: "Filter" }), {
      key: "]",
    });
    expect(screen.getByText("2 of 2")).toBeTruthy();
  });

  it("highlights paired bars on mouse hover and ignores touch hover", () => {
    const { container } = renderCard();
    fireEvent.pointerOver(row(container, PAD), { pointerType: "touch" });
    expect(wrapper(container).hasAttribute("data-hot")).toBe(false);

    fireEvent.pointerOver(row(container, PAD), { pointerType: "mouse" });
    expect(bar(container, PAD).hasAttribute("data-hot")).toBe(true);
    expect(bar(container, LEAD).hasAttribute("data-hot")).toBe(false);

    fireEvent.pointerLeave(wrapper(container));
    expect(wrapper(container).hasAttribute("data-hot")).toBe(false);
  });

  it("clicking a bar reveals hidden tracks by opening collapsed groups and switching to whole mode when needed", () => {
    const { container } = renderCard(undefined, undefined, "changes");
    fireEvent.click(bar(container, PAD));
    expect(wrapper(container).dataset.mode).toBe("changes");
    expect(row(container, PAD).hasAttribute("data-hot")).toBe(true);

    const drums = row(container, 1).closest("details")!;
    expect(drums.open).toBe(false);
    fireEvent.click(bar(container, 1));
    expect(wrapper(container).dataset.mode).toBe("whole");
    expect(drums.open).toBe(true);
    expect(row(container, 1).hasAttribute("data-hot")).toBe(true);
  });

  it("scopes nested group chevrons, preserves stepper-opened groups across re-renders, and exposes deep-only changes to the stepper", () => {
    const nestedBefore = meta([
      track("OUTER", { kind: "group", id: 1 }),
      track("INNER", { kind: "group", id: 2, groupId: 1 }),
      ...Array.from({ length: 10 }, (_, i) =>
        track(`Sub ${i}`, { id: 20 + i, groupId: 2 })
      ),
      track("Synth", { id: 99, devices: ["Wavetable"] }),
    ]);
    const nestedAfter = meta([
      track("OUTER", { kind: "group", id: 1 }),
      track("INNER", { kind: "group", id: 2, groupId: 1 }),
      ...Array.from({ length: 10 }, (_, i) =>
        track(`Sub ${i}`, { id: 20 + i, groupId: 2 })
      ),
      track("Synth", { id: 99, devices: ["Wavetable"] }),
    ]);
    const diff = diffSave(nestedBefore, nestedAfter, ["structure"]);
    const deepDiff = {
      tracks: [
        {
          id: 99,
          name: "Synth",
          kind: "audio" as const,
          status: "changed" as const,
          mixer: {
            volumeDb: { from: -6, to: -3 },
            pan: null,
            muted: null,
            sends: [],
          },
          routing: null,
          frozen: null,
          devices: [],
          clips: [],
          automation: [],
        },
      ],
      sections: [],
      samplesReplaced: [],
      truncated: false,
    };

    const renderNested = (extraLabel = "a") => (
      <SaveDiffControls changes={1} defaultMode="whole">
        <SaveDiffCard
          diff={diff}
          saves={{
            before: { at: "2026-06-14T18:32:00Z" },
            after: { at: "2026-06-14T21:05:00Z" },
          }}
          asOf={new Date("2026-06-20T12:00:00Z")}
          timeZone="UTC"
          deepDiff={deepDiff}
          deepDiffStatus="ok"
          actions={
            <>
              <SaveDiffModeSwitch />
              <SaveDiffStepper />
              <span data-testid="tick">{extraLabel}</span>
            </>
          }
        />
      </SaveDiffControls>
    );

    const { container, rerender } = render(renderNested("a"));

    // Nested group chevrons must not rely on leaking group-open/disclosure selectors.
    const chevrons = container.querySelectorAll(
      "svg.group-open\\/disclosure\\:rotate-90"
    );
    expect(chevrons).toHaveLength(0);

    // Deep-only changed track must carry data-change so the stepper visits it.
    const synthRow = row(container, 12);
    expect(synthRow.hasAttribute("data-change")).toBe(true);

    // Revealing a track inside a collapsed group opens the <details> and keeps
    // it open even when SaveDiffCard re-renders afterwards.
    const innerDetails = row(container, 2).closest("details")!;
    expect(innerDetails.open).toBe(false);
    fireEvent.click(bar(container, 2));
    expect(innerDetails.open).toBe(true);

    rerender(renderNested("b"));
    expect(innerDetails.open).toBe(true);
  });

  it("scrolls large skylines horizontally on phone/coarse inputs and updates the inline readout on tap", () => {
    const sixtyBefore = meta(
      Array.from({ length: 60 }, (_, i) =>
        track(`Track ${i + 1}`, {
          id: i + 1,
          devices: i === 2 ? ["EQ Eight"] : [],
        })
      )
    );
    const sixtyAfter = meta([
      ...Array.from({ length: 60 }, (_, i) =>
        track(`Track ${i + 1}`, {
          id: i + 1,
          devices: i === 2 ? ["EQ Eight", "Saturator"] : [],
        })
      ),
    ]);
    const { container } = renderCard(
      diffSave(sixtyBefore, sixtyAfter, ["structure"])
    );

    const skyline = container.querySelector<HTMLElement>(".skyline")!;
    expect(skyline.className).toContain("phone:[--skyline-col:24px]");
    expect(skyline.className).toContain("coarse:[--skyline-col:24px]");
    expect(skyline.style.getPropertyValue("--skyline-cols")).toBe("60");

    const scroller = skyline.querySelector<HTMLElement>('[role="group"]')!;
    expect(scroller.className).toContain("phone:overflow-x-auto");
    expect(scroller.className).toContain("coarse:overflow-x-auto");

    const readout = container.querySelector<HTMLElement>(
      "[data-skyline-readout]"
    )!;
    expect(readout.className).toContain("phone:flex");
    expect(readout.getAttribute("aria-live")).toBe("polite");
    expect(readout.textContent).toContain("Select a track to inspect");

    fireEvent.click(bar(container, 2));
    expect(bar(container, 2).hasAttribute("data-selected")).toBe(true);
    expect(bar(container, 2).getAttribute("aria-pressed")).toBe("true");
    expect(readout.textContent).toContain("Track 3");
    expect(readout.textContent).toContain("changed");

    fireEvent.click(bar(container, 0));
    expect(bar(container, 0).hasAttribute("data-selected")).toBe(true);
    expect(bar(container, 0).getAttribute("aria-pressed")).toBe("true");
    expect(bar(container, 2).hasAttribute("data-selected")).toBe(false);
    expect(bar(container, 2).getAttribute("aria-pressed")).toBe("false");
    expect(readout.textContent).toContain("Track 1");
    expect(readout.textContent).toContain("unchanged");
  });

  it("exposes skyline bars as roving-tabindex buttons with arrow-key navigation, focus highlighting, and activation reveal", () => {
    const { container } = renderCard(undefined, undefined, "changes");
    const skylineGroup = container.querySelector<HTMLElement>(
      '.skyline [role="group"]'
    )!;
    expect(skylineGroup).toBeTruthy();
    expect(skylineGroup.getAttribute("aria-label")).toContain("13 tracks");

    const buttons = [
      ...skylineGroup.querySelectorAll<HTMLButtonElement>(
        "button[data-diff-bar]"
      ),
    ];
    expect(buttons).toHaveLength(13);
    for (const button of buttons) {
      expect(button.type).toBe("button");
      expect(button.getAttribute("aria-pressed")).toBe("false");
    }

    // Roving tabindex: only the first bar starts at tabIndex 0.
    expect(buttons.filter((b) => b.tabIndex === 0)).toEqual([buttons[0]!]);
    expect(buttons.slice(1).every((b) => b.tabIndex === -1)).toBe(true);

    // Accessible labels carry track name and change state.
    expect(bar(container, 1).getAttribute("aria-label")).toBe(
      "Hit 0, unchanged"
    );
    expect(bar(container, LEAD).getAttribute("aria-label")).toBe(
      "Lead, changed"
    );
    expect(bar(container, PAD).getAttribute("aria-label")).toBe("Pad, added");

    // Focus lights the paired row and ArrowRight/ArrowLeft/Home/End move focus + roving tabIndex.
    act(() => buttons[0]!.focus());
    expect(document.activeElement).toBe(buttons[0]!);
    expect(row(container, 0).hasAttribute("data-hot")).toBe(true);

    fireEvent.keyDown(buttons[0]!, { key: "ArrowRight" });
    expect(document.activeElement).toBe(buttons[1]!);
    expect(buttons[0]!.tabIndex).toBe(-1);
    expect(buttons[1]!.tabIndex).toBe(0);
    expect(row(container, 1).hasAttribute("data-hot")).toBe(true);
    expect(row(container, 0).hasAttribute("data-hot")).toBe(false);
    expect(scrollIntoView).toHaveBeenCalledWith({
      inline: "nearest",
      block: "nearest",
    });

    fireEvent.keyDown(buttons[1]!, { key: "End" });
    expect(document.activeElement).toBe(buttons[12]!);
    expect(buttons[12]!.tabIndex).toBe(0);
    expect(row(container, PAD).hasAttribute("data-hot")).toBe(true);

    // Modifier keys do not hijack browser shortcuts.
    fireEvent.keyDown(buttons[12]!, { key: "ArrowLeft", metaKey: true });
    expect(document.activeElement).toBe(buttons[12]!);

    fireEvent.keyDown(buttons[12]!, { key: "ArrowLeft" });
    expect(document.activeElement).toBe(buttons[11]!);
    expect(row(container, LEAD).hasAttribute("data-hot")).toBe(true);

    fireEvent.keyDown(buttons[11]!, { key: "Home" });
    expect(document.activeElement).toBe(buttons[0]!);
    expect(row(container, 0).hasAttribute("data-hot")).toBe(true);

    // Blurring away from the skyline clears temporary focus highlight when nothing is stepped.
    fireEvent.blur(buttons[0]!, { relatedTarget: null });
    expect(wrapper(container).hasAttribute("data-hot")).toBe(false);

    // Activating the native button (as Enter/Space does) reveals an unchanged collapsed track.
    const drums = row(container, 1).closest("details")!;
    expect(drums.open).toBe(false);
    expect(wrapper(container).dataset.mode).toBe("changes");
    fireEvent.click(buttons[1]!);
    expect(buttons[1]!.getAttribute("aria-pressed")).toBe("true");
    expect(wrapper(container).dataset.mode).toBe("whole");
    expect(drums.open).toBe(true);
    expect(row(container, 1).hasAttribute("data-hot")).toBe(true);

    // Focusing another bar previews it, and blurring restores the revealed/stepped track.
    act(() => buttons[12]!.focus());
    expect(row(container, PAD).hasAttribute("data-hot")).toBe(true);
    expect(row(container, 1).hasAttribute("data-hot")).toBe(false);
    fireEvent.blur(buttons[12]!, { relatedTarget: null });
    expect(row(container, 1).hasAttribute("data-hot")).toBe(true);
    expect(row(container, PAD).hasAttribute("data-hot")).toBe(false);
  });
});
