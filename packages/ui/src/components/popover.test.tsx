import { Popover as PopoverPrimitive } from "@base-ui/react/popover";
import { cleanup, render, screen } from "@testing-library/react";
import { OVERLAY_COLLISION_PADDING } from "@workspace/ui/lib/overlay";
import { afterEach, describe, expect, it, spyOn } from "bun:test";
import { MotionProvider } from "./motion-provider";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";

afterEach(cleanup);

const content = () =>
  document.body.querySelector<HTMLElement>('[data-slot="popover-content"]');

describe("Popover", () => {
  it("clamps width to the viewport, caps height against --available-height and --keyboard, and scrolls vertically", () => {
    const positionerSpy = spyOn(
      PopoverPrimitive.Positioner as unknown as {
        render: (
          props: { collisionPadding?: unknown },
          ref: unknown
        ) => unknown;
      },
      "render"
    );
    try {
      render(
        <Popover open>
          <PopoverTrigger>Open</PopoverTrigger>
          <PopoverContent>
            <p>Popover body</p>
          </PopoverContent>
        </Popover>,
        { wrapper: MotionProvider }
      );

      expect(screen.getByText("Popover body")).toBeTruthy();
      const popup = content()!;
      expect(popup.className).toContain("max-w-[calc(100vw-1rem)]");
      expect(popup.className).toContain(
        "max-h-[min(var(--available-height,calc(100dvh-1rem)),calc(100dvh-var(--keyboard,0px)-1rem))]"
      );
      expect(popup.className).toContain("overflow-y-auto");
      expect(popup.className).toContain("overscroll-contain");
      expect(positionerSpy.mock.calls[0]?.[0]?.collisionPadding).toBe(
        OVERLAY_COLLISION_PADDING
      );
    } finally {
      positionerSpy.mockRestore();
    }
  });
});
