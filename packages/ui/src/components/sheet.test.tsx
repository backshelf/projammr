import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import { MotionProvider } from "./motion-provider";
import {
  EDGE_SPACER,
  Sheet,
  SheetContent,
  SheetTitle,
  SIDE_CLASSES,
  type SheetSide,
} from "./sheet";

afterEach(cleanup);

const overlay = () =>
  document.querySelector<HTMLElement>('[data-slot="sheet-overlay"]');
const content = () =>
  document.querySelector<HTMLElement>('[data-slot="sheet-content"]');

type TestSheetProps = React.ComponentProps<typeof Sheet> & {
  side?: SheetSide;
  onClosed?: () => void;
  dismissOnOutside?: boolean;
};

const TestSheet = ({
  side = "bottom",
  onClosed,
  dismissOnOutside,
  ...props
}: TestSheetProps) => (
  <Sheet {...props}>
    <SheetContent
      side={side}
      onClosed={onClosed}
      dismissOnOutside={dismissOnOutside}
    >
      <SheetTitle>Row actions</SheetTitle>
    </SheetContent>
  </Sheet>
);

describe("Sheet", () => {
  it("renders a titled dialog with side-appropriate swipe direction", () => {
    const { rerender } = render(<TestSheet open side="bottom" />, {
      wrapper: MotionProvider,
    });
    expect(screen.getByRole("dialog", { name: "Row actions" })).toBeTruthy();
    expect(content()!.getAttribute("data-swipe-direction")).toBe("down");

    rerender(<TestSheet open side="right" />);
    expect(content()!.getAttribute("data-swipe-direction")).toBe("right");
  });

  it("closes on outside press by default and stays open when dismissOnOutside is false", async () => {
    const pressOutside = async () => {
      await act(async () => {
        const target = overlay()!;
        fireEvent.pointerDown(target);
        fireEvent.mouseDown(target);
        fireEvent.pointerUp(target);
        fireEvent.mouseUp(target);
        fireEvent.click(target);
      });
    };

    const onOpenChange = mock<(open: boolean) => void>();
    const { rerender } = render(
      <TestSheet open onOpenChange={onOpenChange} />,
      { wrapper: MotionProvider }
    );
    await pressOutside();
    expect(onOpenChange).toHaveBeenCalledWith(false, expect.anything());

    onOpenChange.mockClear();
    rerender(
      <TestSheet open onOpenChange={onOpenChange} dismissOnOutside={false} />
    );
    await pressOutside();
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(content()).not.toBeNull();
  });

  it("fires onClosed once after panel unmounts on controlled close or Escape, and not on open unmount", async () => {
    const seen: (HTMLElement | null)[] = [];
    const onClosed = mock(() => {
      seen.push(content());
    });
    const { rerender } = render(<TestSheet open onClosed={onClosed} />, {
      wrapper: MotionProvider,
    });
    rerender(<TestSheet open={false} onClosed={onClosed} />);
    await waitFor(() => expect(onClosed).toHaveBeenCalledTimes(1));
    expect(seen).toEqual([null]);
    expect(overlay()).toBeNull();

    cleanup();
    onClosed.mockClear();
    seen.length = 0;
    render(<TestSheet defaultOpen onClosed={onClosed} />, {
      wrapper: MotionProvider,
    });
    await act(async () => {
      fireEvent.keyDown(content()!, { key: "Escape" });
    });
    await waitFor(() => expect(onClosed).toHaveBeenCalledTimes(1));
    expect(seen).toEqual([null]);

    cleanup();
    onClosed.mockClear();
    const { unmount } = render(<TestSheet open onClosed={onClosed} />, {
      wrapper: MotionProvider,
    });
    unmount();
    await act(async () => {
      await Promise.resolve();
    });
    expect(onClosed).not.toHaveBeenCalled();
  });

  it("lifts bottom sheets above --keyboard, suppresses safe-area spacer when keyboard is up, and pads left/right sheets at top", () => {
    expect(SIDE_CLASSES.bottom).toContain("bottom-[var(--keyboard,0px)]");
    expect(EDGE_SPACER).toContain("[[data-keyboard]_&]:after:h-0");
    expect(SIDE_CLASSES.left).toContain("pt-[env(safe-area-inset-top)]");
    expect(SIDE_CLASSES.right).toContain("pt-[env(safe-area-inset-top)]");
  });

  it("dismisses a modal sheet on popstate Back without closing when modalScope is false", async () => {
    const onOpenChange = mock<(open: boolean) => void>();
    const view = render(<TestSheet open onOpenChange={onOpenChange} />, {
      wrapper: MotionProvider,
    });

    window.history.replaceState({}, "", "/");
    await act(async () => {
      window.dispatchEvent(new PopStateEvent("popstate", { state: {} }));
    });
    expect(onOpenChange).toHaveBeenCalledWith(false, expect.anything());
    view.unmount();

    onOpenChange.mockClear();
    const peek = render(
      <Sheet open onOpenChange={onOpenChange}>
        <SheetContent side="right" modalScope={false}>
          <SheetTitle>Peek</SheetTitle>
        </SheetContent>
      </Sheet>,
      { wrapper: MotionProvider }
    );
    await act(async () => {
      window.dispatchEvent(new PopStateEvent("popstate", { state: {} }));
    });
    expect(onOpenChange).not.toHaveBeenCalled();
    peek.unmount();
  });

  it("uses the shared BACKDROP scrim rather than raw bg-black/80", () => {
    render(<TestSheet open />, { wrapper: MotionProvider });
    const scrim = overlay();
    expect(scrim?.className).toContain("bg-[oklch(0.09_0_0/55%)]");
    expect(scrim?.className).toContain("backdrop-blur-sm");
    expect(scrim?.className).not.toContain("bg-black/80");
  });
});
