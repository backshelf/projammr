import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";
import { POPUP_PHONE_FULL_HEIGHT } from "@workspace/ui/lib/overlay";
import { Command, CommandDialog, CommandInput, CommandList } from "./command";
import { MotionProvider } from "./motion-provider";

afterEach(cleanup);

const dialogContent = () =>
  document.body.querySelector<HTMLElement>('[data-slot="dialog-content"]');

describe("CommandDialog", () => {
  it("resets POPUP 85dvh max-height on phone viewports while keeping desktop cap", () => {
    render(
      <CommandDialog open>
        <Command>
          <CommandInput placeholder="Search" />
          <CommandList />
        </Command>
      </CommandDialog>,
      { wrapper: MotionProvider }
    );

    expect(screen.getByPlaceholderText("Search")).toBeTruthy();
    const popup = dialogContent()!;
    for (const token of POPUP_PHONE_FULL_HEIGHT.split(/\s+/)) {
      expect(popup.className).toContain(token);
    }
    expect(popup.className).toContain(
      "phone:max-h-[calc(100dvh-var(--keyboard,0px))]"
    );
    expect(popup.className).toContain(
      "max-h-[min(85dvh,calc(100dvh-var(--keyboard,0px)-env(safe-area-inset-top)-2rem))]"
    );
  });

  it("allows callers to override phone max-height via className", () => {
    render(
      <CommandDialog open className="phone:max-h-96">
        <Command>
          <CommandInput placeholder="Search" />
          <CommandList />
        </Command>
      </CommandDialog>,
      { wrapper: MotionProvider }
    );

    const popup = dialogContent()!;
    expect(popup.className).toContain("phone:max-h-96");
    expect(popup.className).not.toContain(
      "phone:max-h-[calc(100dvh-var(--keyboard,0px))]"
    );
  });
});
