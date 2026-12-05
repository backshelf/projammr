import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import { MotionProvider } from "./motion-provider";
import { PULL_THRESHOLD_PX, PullToRefresh } from "./pull-to-refresh";

afterEach(cleanup);

function touchEvent(
  type: "touchstart" | "touchmove" | "touchend",
  coords?: { clientX: number; clientY: number }
) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  const touches = coords ? [coords] : [];
  Object.defineProperty(event, "touches", { value: touches });
  return event;
}

describe("PullToRefresh", () => {
  it("triggers onRefresh when pulled past threshold at scrollTop === 0", async () => {
    const onRefresh = mock(() => {});
    const { container } = render(
      <MotionProvider>
        <PullToRefresh onRefresh={onRefresh}>
          <div data-scroll-root="main" style={{ height: 400 }}>
            <p>Content</p>
          </div>
        </PullToRefresh>
      </MotionProvider>
    );

    const scroller =
      container.querySelector<HTMLElement>("[data-scroll-root]")!;
    scroller.scrollTop = 0;

    act(() => {
      scroller.dispatchEvent(
        touchEvent("touchstart", { clientX: 50, clientY: 10 })
      );
      scroller.dispatchEvent(
        touchEvent("touchmove", {
          clientX: 52,
          clientY: 10 + Math.ceil(PULL_THRESHOLD_PX / 0.45) + 20,
        })
      );
    });

    expect(
      container
        .querySelector('[data-slot="pull-to-refresh-indicator"]')
        ?.getAttribute("data-state")
    ).toBe("ready");

    act(() => {
      scroller.dispatchEvent(touchEvent("touchend"));
    });

    expect(onRefresh).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(
        container.querySelector('[data-slot="pull-to-refresh-indicator"]')
      ).toBeNull()
    );
  });

  it("ignores pulls when scrolled down or dragging horizontally", () => {
    const onRefresh = mock(() => {});
    const { container } = render(
      <MotionProvider>
        <PullToRefresh onRefresh={onRefresh}>
          <div data-scroll-root="main">
            <p>Content</p>
          </div>
        </PullToRefresh>
      </MotionProvider>
    );

    const scroller =
      container.querySelector<HTMLElement>("[data-scroll-root]")!;
    Object.defineProperty(scroller, "scrollTop", {
      configurable: true,
      writable: true,
      value: 120,
    });

    act(() => {
      scroller.dispatchEvent(
        touchEvent("touchstart", { clientX: 50, clientY: 10 })
      );
      scroller.dispatchEvent(
        touchEvent("touchmove", { clientX: 50, clientY: 220 })
      );
      scroller.dispatchEvent(touchEvent("touchend"));
    });
    expect(onRefresh).not.toHaveBeenCalled();

    scroller.scrollTop = 0;
    act(() => {
      scroller.dispatchEvent(
        touchEvent("touchstart", { clientX: 50, clientY: 10 })
      );
      scroller.dispatchEvent(
        touchEvent("touchmove", { clientX: 220, clientY: 30 })
      );
      scroller.dispatchEvent(touchEvent("touchend"));
    });
    expect(onRefresh).not.toHaveBeenCalled();
  });

  it("settles cleanly without jamming in Refreshing when onRefresh throws synchronously or rejects", async () => {
    const errorSpy = mock(() => {});
    const originalError = console.error;
    console.error = errorSpy;

    try {
      const syncThrow = mock(() => {
        throw new Error("sync boom");
      });
      const { container, rerender } = render(
        <MotionProvider>
          <PullToRefresh onRefresh={syncThrow}>
            <div data-scroll-root="main" style={{ height: 400 }}>
              <p>Content</p>
            </div>
          </PullToRefresh>
        </MotionProvider>
      );

      const scroller =
        container.querySelector<HTMLElement>("[data-scroll-root]")!;
      scroller.scrollTop = 0;

      act(() => {
        scroller.dispatchEvent(
          touchEvent("touchstart", { clientX: 50, clientY: 10 })
        );
        scroller.dispatchEvent(
          touchEvent("touchmove", {
            clientX: 52,
            clientY: 10 + Math.ceil(PULL_THRESHOLD_PX / 0.45) + 20,
          })
        );
        scroller.dispatchEvent(touchEvent("touchend"));
      });

      await waitFor(() =>
        expect(
          container.querySelector('[data-slot="pull-to-refresh-indicator"]')
        ).toBeNull()
      );
      expect(syncThrow).toHaveBeenCalledTimes(1);
      expect(errorSpy).toHaveBeenCalledTimes(1);

      const asyncReject = mock(async () => {
        throw new Error("async boom");
      });
      rerender(
        <MotionProvider>
          <PullToRefresh onRefresh={asyncReject}>
            <div data-scroll-root="main" style={{ height: 400 }}>
              <p>Content</p>
            </div>
          </PullToRefresh>
        </MotionProvider>
      );

      act(() => {
        scroller.dispatchEvent(
          touchEvent("touchstart", { clientX: 50, clientY: 10 })
        );
        scroller.dispatchEvent(
          touchEvent("touchmove", {
            clientX: 52,
            clientY: 10 + Math.ceil(PULL_THRESHOLD_PX / 0.45) + 20,
          })
        );
        scroller.dispatchEvent(touchEvent("touchend"));
      });

      await waitFor(() =>
        expect(
          container.querySelector('[data-slot="pull-to-refresh-indicator"]')
        ).toBeNull()
      );
      expect(asyncReject).toHaveBeenCalledTimes(1);
      expect(errorSpy).toHaveBeenCalledTimes(2);
    } finally {
      console.error = originalError;
    }
  });
});
