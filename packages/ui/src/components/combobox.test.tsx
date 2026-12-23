import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import {
  Combobox,
  ComboboxChip,
  ComboboxChips,
  ComboboxContent,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  ComboboxTrigger,
} from "./combobox";
import { MotionProvider } from "./motion-provider";

afterEach(cleanup);

describe("Combobox", () => {
  it("completes controlled open/close exit via AnimatePresence and fires onOpenChangeComplete once", async () => {
    const onOpenChangeComplete = mock<(open: boolean) => void>();
    const ui = (open: boolean) => (
      <Combobox open={open} onOpenChangeComplete={onOpenChangeComplete}>
        <ComboboxInput placeholder="Pick project" />
        <ComboboxContent>
          <ComboboxList>
            <ComboboxItem value="p1">Project One</ComboboxItem>
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
    );

    const { rerender } = render(ui(true), { wrapper: MotionProvider });
    expect(
      document.querySelector('[data-slot="combobox-content"]')
    ).not.toBeNull();

    rerender(ui(false));
    await waitFor(() =>
      expect(
        document.querySelector('[data-slot="combobox-content"]')
      ).toBeNull()
    );
    expect(
      onOpenChangeComplete.mock.calls.filter(([open]) => !open)
    ).toHaveLength(1);
  });

  it("provides default aria-labels on ComboboxTrigger and ComboboxClear and hides decorative icons", () => {
    render(
      <Combobox items={["Synth", "Bass"]} defaultValue="Synth">
        <ComboboxInput showTrigger showClear aria-label="Instrument" />
      </Combobox>
    );

    const trigger = screen.getByRole("button", { name: "Toggle options" });
    expect(trigger.getAttribute("aria-label")).toBe("Toggle options");
    expect(trigger.querySelector("svg")?.getAttribute("aria-hidden")).toBe(
      "true"
    );

    const clear = screen.getByRole("button", { name: "Clear selection" });
    expect(clear.getAttribute("aria-label")).toBe("Clear selection");
    expect(clear.querySelector("svg")?.getAttribute("aria-hidden")).toBe(
      "true"
    );
  });

  it("omits default aria-label on ComboboxTrigger when children or explicit label props are supplied", () => {
    const { container } = render(
      <Combobox items={["Synth"]}>
        <ComboboxTrigger>Choose</ComboboxTrigger>
        <ComboboxTrigger aria-label="Open instruments" />
        <span id="ext-label">External</span>
        <ComboboxTrigger aria-labelledby="ext-label" />
      </Combobox>
    );

    const triggers = Array.from(
      container.querySelectorAll<HTMLButtonElement>(
        '[data-slot="combobox-trigger"]'
      )
    );
    expect(triggers).toHaveLength(3);

    const [withChildren, withAriaLabel, withLabelledBy] = triggers;
    expect(withChildren?.textContent).toBe("Choose");
    expect(withChildren?.hasAttribute("aria-label")).toBe(false);

    expect(withAriaLabel?.getAttribute("aria-label")).toBe("Open instruments");

    expect(withLabelledBy?.getAttribute("aria-labelledby")).toBe("ext-label");
    expect(withLabelledBy?.hasAttribute("aria-label")).toBe(false);
  });

  it("labels ComboboxChip remove buttons and hides decorative X icons", () => {
    render(
      <Combobox items={["Synth", "Drums"]} multiple defaultValue={["Synth"]}>
        <ComboboxChips>
          <ComboboxChip>Synth</ComboboxChip>
          <ComboboxChip>
            <span>Drums</span>
          </ComboboxChip>
          <ComboboxChip removeLabel="Delete custom chip">Bass</ComboboxChip>
        </ComboboxChips>
      </Combobox>
    );

    const synthRemove = screen.getByRole("button", { name: "Remove Synth" });
    expect(synthRemove.querySelector("svg")?.getAttribute("aria-hidden")).toBe(
      "true"
    );

    const fallbackRemove = screen.getByRole("button", { name: "Remove item" });
    expect(
      fallbackRemove.querySelector("svg")?.getAttribute("aria-hidden")
    ).toBe("true");

    expect(
      screen.getByRole("button", { name: "Delete custom chip" })
    ).toBeTruthy();
  });
});
