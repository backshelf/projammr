import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import { cleanup, render, renderHook } from "@testing-library/react";
import { stubGlobal, unstubAllGlobals } from "@workspace/test/globals";
import type { ReactNode } from "react";

const triggerHaptic = mock();
mock.module("use-haptic", () => ({
  useHaptic: () => ({ triggerHaptic }),
}));

const { HapticsProvider, useHaptics } = await import("./haptics");

/** A finger landing on `target`, the way a touch screen reports it. */
function touch(target: Element) {
  const event = new Event("pointerdown", { bubbles: true });
  Object.defineProperty(event, "pointerType", { value: "touch" });
  target.dispatchEvent(event);
}

beforeEach(() => {
  // A touch device: the primary pointer is coarse.
  stubGlobal("matchMedia", (query: string) => ({
    matches: query === "(pointer: coarse)",
    media: query,
    addEventListener() {},
    removeEventListener() {},
  }));
});

afterEach(() => {
  cleanup();
  unstubAllGlobals();
  triggerHaptic.mockClear();
});

const provider =
  (enabled: boolean) =>
  ({ children }: { children: ReactNode }) => (
    <HapticsProvider enabled={enabled}>{children}</HapticsProvider>
  );

describe("HapticsProvider", () => {
  it("buzzes a press and a useHaptics call while enabled", () => {
    const { getByRole } = render(<button type="button">Play</button>, {
      wrapper: provider(true),
    });
    touch(getByRole("button"));
    expect(triggerHaptic).toHaveBeenCalledTimes(1);

    const { result } = renderHook(useHaptics, { wrapper: provider(true) });
    result.current();
    expect(triggerHaptic).toHaveBeenCalledTimes(2);
  });

  it("buzzes nothing, pressed or called, once the viewer turns it off", () => {
    const { getByRole } = render(<button type="button">Play</button>, {
      wrapper: provider(false),
    });
    touch(getByRole("button"));

    const { result } = renderHook(useHaptics, { wrapper: provider(false) });
    result.current();

    expect(triggerHaptic).not.toHaveBeenCalled();
  });

  it("buzzes only once on touch tap of ResponsivePickerCreate, ResponsivePickerClear, and EdgeBarcode", async () => {
    const {
      ResponsivePicker,
      ResponsivePickerClear,
      ResponsivePickerContent,
      ResponsivePickerCreate,
      ResponsivePickerTrigger,
    } = await import("./responsive-picker");
    const { EdgeBarcode } = await import("./edge-barcode");
    const { MotionProvider } = await import("./motion-provider");
    const { fireEvent, act } = await import("@testing-library/react");

    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: mock(async () => {}) },
    });

    const { getByRole } = render(
      <HapticsProvider enabled>
        <MotionProvider>
          <ResponsivePicker defaultOpen>
            <ResponsivePickerTrigger asChild>
              <button type="button">Open</button>
            </ResponsivePickerTrigger>
            <ResponsivePickerContent title="Pick">
              <ResponsivePickerCreate onSelect={() => {}}>
                Create item
              </ResponsivePickerCreate>
              <ResponsivePickerClear onSelect={() => {}}>
                Clear
              </ResponsivePickerClear>
            </ResponsivePickerContent>
          </ResponsivePicker>
          <EdgeBarcode value="USRC17607839" kind="ISRC" />
        </MotionProvider>
      </HapticsProvider>
    );

    const createBtn = getByRole("button", { name: "Create item" });
    touch(createBtn);
    fireEvent.click(createBtn);
    expect(triggerHaptic).toHaveBeenCalledTimes(1);

    triggerHaptic.mockClear();
    const clearBtn = getByRole("button", { name: "Clear" });
    touch(clearBtn);
    fireEvent.click(clearBtn);
    expect(triggerHaptic).toHaveBeenCalledTimes(1);

    triggerHaptic.mockClear();
    const barcodeBtn = getByRole("button", { name: /USRC17607839/ });
    touch(barcodeBtn);
    await act(async () => {
      fireEvent.click(barcodeBtn);
    });
    expect(triggerHaptic).toHaveBeenCalledTimes(1);
  });

  it("syncs Tabs haptic deduplication when controlled value changes programmatically", async () => {
    const { Tabs, TabsList, TabsTrigger } = await import("./tabs");
    const { fireEvent } = await import("@testing-library/react");

    const { rerender, getByRole } = render(
      <HapticsProvider enabled>
        <Tabs value="a" onValueChange={() => {}}>
          <TabsList>
            <TabsTrigger value="a">Tab A</TabsTrigger>
            <TabsTrigger value="b">Tab B</TabsTrigger>
          </TabsList>
        </Tabs>
      </HapticsProvider>
    );

    // Programmatically move controlled Tabs to "b" without firing onValueChange.
    rerender(
      <HapticsProvider enabled>
        <Tabs value="b" onValueChange={() => {}}>
          <TabsList>
            <TabsTrigger value="a">Tab A</TabsTrigger>
            <TabsTrigger value="b">Tab B</TabsTrigger>
          </TabsList>
        </Tabs>
      </HapticsProvider>
    );

    triggerHaptic.mockClear();
    // Clicking back to "a" is a real move from "b" -> "a" and must buzz once.
    fireEvent.click(getByRole("tab", { name: "Tab A" }));
    expect(triggerHaptic).toHaveBeenCalledTimes(1);
  });
});
