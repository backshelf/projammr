import { Select as SelectPrimitive } from "@base-ui/react/select";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import {
  OVERLAY_COLLISION_PADDING,
  OVERLAY_MAX_HEIGHT,
  OVERLAY_MAX_WIDTH,
} from "@workspace/ui/lib/overlay";
import { afterEach, describe, expect, it, mock, spyOn } from "bun:test";
import * as React from "react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./select";
import { ModalScopeProvider } from "../lib/modal-scope";
import { MotionProvider } from "./motion-provider";

afterEach(cleanup);

describe("Select", () => {
  const items = [
    { value: "a", label: "Alpha" },
    { value: "b", label: "Beta" },
  ];

  function ItemsSelect(props: Partial<React.ComponentProps<typeof Select>>) {
    return (
      <Select items={items} {...props}>
        <SelectTrigger>
          <SelectValue placeholder="Choose a key" />
        </SelectTrigger>
        <SelectContent>
          {items.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              {item.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  }

  const triggerText = () =>
    document.querySelector<HTMLElement>('[data-slot="select-trigger"]')
      ?.textContent;

  it("fires onValueChange on pointerDown + click", () => {
    const onValueChange = mock<(value: string | null) => void>();
    render(<ItemsSelect open onValueChange={onValueChange} />, {
      wrapper: MotionProvider,
    });

    const item = screen.getByText("Beta");
    fireEvent.pointerDown(item);
    fireEvent.click(item);
    expect(onValueChange).toHaveBeenCalledWith("b", expect.anything());
  });

  it("displays the matched item label or placeholder in the trigger", () => {
    const { rerender } = render(<ItemsSelect value={null} />, {
      wrapper: MotionProvider,
    });
    expect(triggerText()).toBe("Choose a key");

    rerender(<ItemsSelect value="b" />);
    expect(triggerText()).toBe("Beta");
  });

  it("clamps popup width, caps list height against --keyboard, and defaults collisionPadding to 8", () => {
    const positionerSpy = spyOn(
      SelectPrimitive.Positioner as unknown as {
        render: (
          props: { collisionPadding?: unknown },
          ref: unknown
        ) => unknown;
      },
      "render"
    );
    try {
      render(<ItemsSelect open />, { wrapper: MotionProvider });

      const popup = document.body.querySelector<HTMLElement>(
        '[data-slot="select-content"]'
      )!;
      const list = document.body.querySelector<HTMLElement>(
        '[data-slot="select-list"]'
      )!;

      expect(popup.className).toContain(OVERLAY_MAX_WIDTH);
      expect(list.className).toContain(OVERLAY_MAX_HEIGHT);
      expect(list.className).toContain("overflow-y-auto");
      expect(positionerSpy.mock.calls[0]?.[0]?.collisionPadding).toBe(
        OVERLAY_COLLISION_PADDING
      );
    } finally {
      positionerSpy.mockRestore();
    }
  });

  it("preserves caller className and collisionPadding overrides on SelectContent", () => {
    const positionerSpy = spyOn(
      SelectPrimitive.Positioner as unknown as {
        render: (
          props: { collisionPadding?: unknown },
          ref: unknown
        ) => unknown;
      },
      "render"
    );
    try {
      render(
        <Select items={items} open>
          <SelectTrigger>
            <SelectValue placeholder="Choose a key" />
          </SelectTrigger>
          <SelectContent className="max-w-60" collisionPadding={16}>
            {items.map((item) => (
              <SelectItem key={item.value} value={item.value}>
                {item.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>,
        { wrapper: MotionProvider }
      );

      const popup = document.body.querySelector<HTMLElement>(
        '[data-slot="select-content"]'
      )!;
      expect(popup.className).toContain("max-w-60");
      expect(popup.className).not.toContain(OVERLAY_MAX_WIDTH);
      expect(positionerSpy.mock.calls[0]?.[0]?.collisionPadding).toBe(16);
    } finally {
      positionerSpy.mockRestore();
    }
  });

  it("applies responsive width on SelectTrigger and truncation bounds on SelectValue", () => {
    render(<ItemsSelect value="a" />, { wrapper: MotionProvider });
    const trigger = document.querySelector<HTMLElement>(
      '[data-slot="select-trigger"]'
    )!;
    const value = document.querySelector<HTMLElement>(
      '[data-slot="select-value"]'
    )!;
    expect(trigger.className).toContain("max-w-full");
    expect(trigger.className).toContain("min-w-0");
    expect(value.className).toContain("min-w-0");
    expect(value.className).toContain("truncate");
  });

  it("lets callers override SelectTrigger min-w-0 without leaving min-w-0 on the trigger", () => {
    render(
      <Select items={items} value="a">
        <SelectTrigger className="min-w-24">
          <SelectValue placeholder="Choose a key" />
        </SelectTrigger>
      </Select>,
      { wrapper: MotionProvider }
    );
    const trigger = document.querySelector<HTMLElement>(
      '[data-slot="select-trigger"]'
    )!;
    const value = document.querySelector<HTMLElement>(
      '[data-slot="select-value"]'
    )!;
    expect(trigger.className).toContain("min-w-24");
    expect(trigger.className).not.toContain("min-w-0");
    expect(value.className).toContain("min-w-0");
    expect(value.className).toContain("truncate");
  });

  it("pushes modal scope while open, releases on close and unmount, and respects modalScope={false}", () => {
    const release = mock();
    const push = mock(() => release);

    const renderSelect = (open: boolean, modalScope?: boolean) => (
      <MotionProvider>
        <ModalScopeProvider push={push}>
          <Select items={items} open={open}>
            <SelectTrigger>
              <SelectValue placeholder="Choose a key" />
            </SelectTrigger>
            <SelectContent modalScope={modalScope}>
              {items.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </ModalScopeProvider>
      </MotionProvider>
    );

    const { rerender, unmount } = render(renderSelect(false));
    expect(push).not.toHaveBeenCalled();

    rerender(renderSelect(true));
    expect(push).toHaveBeenCalledTimes(1);

    rerender(renderSelect(false));
    expect(release).toHaveBeenCalledTimes(1);

    rerender(renderSelect(true, false));
    expect(push).toHaveBeenCalledTimes(1);

    rerender(renderSelect(true));
    expect(push).toHaveBeenCalledTimes(2);
    unmount();
    expect(release).toHaveBeenCalledTimes(2);
  });
});
