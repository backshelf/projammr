import { afterEach, describe, expect, test } from "bun:test";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";

import type { SetMeta } from "../ipc";
import { base } from "../test-support";
import { SkylineReadout } from "./skyline-readout";
import { skylineStructure } from "./skyline-model";

afterEach(() => {
  cleanup();
  document.documentElement.removeAttribute("data-motion");
});

const structure = skylineStructure({
  head: base.headMeta as SetMeta,
  latest: base.latestMeta as SetMeta,
  live: null,
  changed: [],
})!;

function showReadout(): HTMLElement {
  render(<SkylineReadout structure={structure} committed />);
  return screen.getByRole("group", { name: "The set's tracks" });
}
const spoken = (): string =>
  document.querySelector("[aria-live]")?.textContent ?? "";
const bars = (): Element[] => [...document.querySelectorAll("[data-diff-bar]")];

describe("SkylineReadout", () => {
  test("marks changed tracks in changes mode, shows whole mode when unchanged, and handles uncommitted sets", () => {
    const group = showReadout();
    expect(group.getAttribute("data-mode")).toBe("changes");
    expect(bars().map((b) => b.getAttribute("data-mark"))).toEqual([
      null,
      "changed",
      "added",
      null,
    ]);
    expect(spoken()).toBe("2 tracks changed since the last commit");
    expect([...document.querySelectorAll("[tabindex]")]).toEqual([group]);
    cleanup();

    render(<SkylineReadout structure={structure} committed={false} />);
    expect(spoken()).toBe("4 tracks, none committed yet");
    cleanup();

    const quiet = skylineStructure({
      head: base.headMeta as SetMeta,
      latest: base.headMeta as SetMeta,
      live: null,
      changed: [],
    })!;
    render(<SkylineReadout structure={quiet} committed />);
    expect(
      screen
        .getByRole("group", { name: "The set's tracks" })
        .getAttribute("data-mode")
    ).toBe("whole");
    expect(spoken()).toBe("No track has changed since the last commit");
  });

  test("focuses first lit track and navigates with ArrowRight/ArrowLeft/Home/End, resetting on blur", () => {
    const group = showReadout();
    act(() => group.focus());
    expect(spoken()).toBe("Bass \u00b7 +EQ Eight");
    expect(bars()[1]!.hasAttribute("data-hot")).toBe(true);

    fireEvent.keyDown(group, { key: "ArrowRight" });
    expect(spoken()).toBe("Pad \u00b7 added");
    expect(
      bars()
        .filter((b) => b.hasAttribute("data-hot"))
        .map((b) => b.getAttribute("data-diff-bar"))
    ).toEqual(["2"]);

    fireEvent.keyDown(group, { key: "Home" });
    expect(spoken()).toBe("Drums \u00b7 1 device");
    fireEvent.keyDown(group, { key: "ArrowLeft" });
    expect(spoken()).toBe("Drums \u00b7 1 device");
    fireEvent.keyDown(group, { key: "End" });
    expect(spoken()).toBe("Master");

    expect(fireEvent.keyDown(group, { key: "Tab" })).toBe(true);
    expect(fireEvent.keyDown(group, { key: "ArrowRight", metaKey: true })).toBe(
      true
    );
    expect(spoken()).toBe("Master");

    act(() => group.blur());
    expect(spoken()).toBe("2 tracks changed since the last commit");
    expect(group.hasAttribute("data-hot")).toBe(false);
  });

  test("previews on hover, pins on click across pointer leave, and respects reduced motion", () => {
    const group = showReadout();

    fireEvent.pointerOver(bars()[2]!);
    expect(spoken()).toBe("Pad \u00b7 added");
    fireEvent.pointerLeave(group);
    expect(spoken()).toBe("2 tracks changed since the last commit");

    fireEvent.click(bars()[2]!);
    fireEvent.pointerLeave(group);
    expect(spoken()).toBe("Pad · added");
    expect(bars()[2]!.hasAttribute("data-hot")).toBe(true);

    cleanup();
    document.documentElement.setAttribute("data-motion", "reduce");
    expect(showReadout().hasAttribute("data-reduced-motion")).toBe(true);
  });
});
