import { Tooltip as TooltipPrimitive } from "@base-ui/react/tooltip";
import { cleanup, render, screen } from "@testing-library/react";
import { OVERLAY_COLLISION_PADDING } from "@workspace/ui/lib/overlay";
import { afterEach, describe, expect, it, spyOn } from "bun:test";
import { MotionProvider } from "./motion-provider";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "./tooltip";

afterEach(cleanup);

const tooltipContent = () =>
  document.body.querySelector<HTMLElement>('[data-slot="tooltip-content"]');

const spyPositioner = <P extends { collisionPadding?: unknown }>(
  positioner: unknown
) =>
  spyOn(
    positioner as { render: (props: P, ref: unknown) => unknown },
    "render"
  );

describe("TooltipContent", () => {
  it("clamps width to min(20rem, calc(100vw - 1rem)) and defaults collisionPadding to 8", () => {
    const positionerSpy = spyPositioner(TooltipPrimitive.Positioner);
    try {
      render(
        <TooltipProvider>
          <Tooltip open>
            <TooltipTrigger>Info</TooltipTrigger>
            <TooltipContent>Helpful hint near the screen edge</TooltipContent>
          </Tooltip>
        </TooltipProvider>,
        { wrapper: MotionProvider }
      );

      expect(
        screen.getByText("Helpful hint near the screen edge")
      ).toBeTruthy();
      const popup = tooltipContent()!;
      expect(popup.className).toContain("max-w-[min(20rem,calc(100vw-1rem))]");
      expect(positionerSpy).toHaveBeenCalled();
      const firstCallProps = positionerSpy.mock.calls[0]?.[0];
      expect(firstCallProps?.collisionPadding).toBe(OVERLAY_COLLISION_PADDING);
    } finally {
      positionerSpy.mockRestore();
    }
  });

  it("preserves caller className and collisionPadding overrides", () => {
    const positionerSpy = spyPositioner(TooltipPrimitive.Positioner);
    try {
      render(
        <TooltipProvider>
          <Tooltip open>
            <TooltipTrigger>Info</TooltipTrigger>
            <TooltipContent className="max-w-sm" collisionPadding={16}>
              Custom tooltip
            </TooltipContent>
          </Tooltip>
        </TooltipProvider>,
        { wrapper: MotionProvider }
      );

      const popup = tooltipContent()!;
      expect(popup.className).toContain("max-w-sm");
      expect(popup.className).not.toContain(
        "max-w-[min(20rem,calc(100vw-1rem))]"
      );
      const firstCallProps = positionerSpy.mock.calls[0]?.[0];
      expect(firstCallProps?.collisionPadding).toBe(16);
    } finally {
      positionerSpy.mockRestore();
    }
  });
});
