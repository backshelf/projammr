import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import { DEFAULT_POLICIES } from "@/lib/policies/policies";
import { PoliciesProvider } from "@/lib/policies/provider";

const seekMock = mock();
let mockDuration = 120;
let latestProgressDraw: ((seconds: number) => void) | null = null;

mock.module("@/components/music-player/player-hooks", () => ({
  useDuration: () => mockDuration,
  useMusicPlayerStore: () => ({
    getProgress: () => 30,
    subscribeProgress: () => () => {},
  }),
  usePlayerActions: () => ({ seek: seekMock }),
  useProgressFrames: (draw: (seconds: number) => void, active = true) => {
    latestProgressDraw = active ? draw : null;
  },
  writeAttribute: (element: Element | null, name: string, value: string) => {
    if (element && element.getAttribute(name) !== value) {
      element.setAttribute(name, value);
    }
  },
  writeText: (node: Node | null, text: string) => {
    if (node && node.textContent !== text) {
      node.textContent = text;
    }
  },
}));

const { Scrub } = await import("./Scrub");

const origRaf = globalThis.requestAnimationFrame;
const origCancelRaf = globalThis.cancelAnimationFrame;

beforeEach(() => {
  seekMock.mockClear();
  mockDuration = 120;
  latestProgressDraw = null;
});

afterEach(() => {
  globalThis.requestAnimationFrame = origRaf;
  globalThis.cancelAnimationFrame = origCancelRaf;
  cleanup();
});

describe("Scrub pointer cancel", () => {
  it("cancels an active drag on pointercancel without seeking, while pointerup commits", () => {
    render(
      <PoliciesProvider policies={DEFAULT_POLICIES}>
        <Scrub size="card" />
      </PoliciesProvider>
    );

    const slider = screen.getByRole("slider");
    slider.setPointerCapture = mock();
    slider.getBoundingClientRect = () =>
      ({
        left: 0,
        width: 200,
        top: 0,
        height: 10,
        right: 200,
        bottom: 10,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }) as DOMRect;

    fireEvent.pointerDown(slider, { pointerId: 1, clientX: 100 });
    fireEvent.pointerCancel(slider, { pointerId: 1, clientX: 180 });
    expect(seekMock).not.toHaveBeenCalled();

    fireEvent.pointerDown(slider, { pointerId: 2, clientX: 100 });
    fireEvent.pointerUp(slider, { pointerId: 2, clientX: 100 });
    expect(seekMock).toHaveBeenCalledTimes(1);
    expect(seekMock).toHaveBeenCalledWith(60);
  });

  it("gives card and full sliders a 44px coarse-pointer hit area", () => {
    const { rerender } = render(
      <PoliciesProvider policies={DEFAULT_POLICIES}>
        <Scrub size="card" showTimes={true} />
      </PoliciesProvider>
    );
    expect(screen.getByRole("slider").className).toContain("coarse:h-11");

    rerender(
      <PoliciesProvider policies={DEFAULT_POLICIES}>
        <Scrub size="card" showTimes={false} />
      </PoliciesProvider>
    );
    expect(screen.getByRole("slider").className).toContain("coarse:h-11");

    rerender(
      <PoliciesProvider policies={DEFAULT_POLICIES}>
        <Scrub size="full" />
      </PoliciesProvider>
    );
    expect(screen.getByRole("slider").className).toContain("coarse:h-11");
  });

  it("sets initial aria-valuenow and aria-valuetext before animation frames run", () => {
    const { rerender } = render(
      <PoliciesProvider policies={DEFAULT_POLICIES}>
        <Scrub size="card" />
      </PoliciesProvider>
    );

    const slider = screen.getByRole("slider", { name: "Seek" });
    expect(slider.getAttribute("aria-valuenow")).toBe("30");
    expect(slider.getAttribute("aria-valuetext")).toBe("0:30 of 2:00");

    rerender(
      <PoliciesProvider policies={DEFAULT_POLICIES}>
        <Scrub size="card" active={false} />
      </PoliciesProvider>
    );
    expect(slider.getAttribute("aria-valuenow")).toBe("0");
    expect(slider.getAttribute("aria-valuetext")).toBe("0:00 of 2:00");

    mockDuration = 0;
    rerender(
      <PoliciesProvider policies={DEFAULT_POLICIES}>
        <Scrub size="card" />
      </PoliciesProvider>
    );
    expect(slider.getAttribute("aria-valuenow")).toBe("0");
    expect(slider.getAttribute("aria-valuetext")).toBe("0:00");
  });

  it("caches getBoundingClientRect once per drag, coalesces pointermove via rAF, writes leaf refs directly, and cancels cleanly", () => {
    const rafQueue = new Map<number, FrameRequestCallback>();
    let nextId = 1;
    const cancelSpy = mock((id: number) => {
      rafQueue.delete(id);
    });
    globalThis.requestAnimationFrame = mock((cb: FrameRequestCallback) => {
      const id = nextId++;
      rafQueue.set(id, cb);
      return id;
    });
    globalThis.cancelAnimationFrame = cancelSpy;

    const flushRaf = () => {
      const callbacks = [...rafQueue.values()];
      rafQueue.clear();
      for (const cb of callbacks) cb(16);
    };

    const { unmount } = render(
      <PoliciesProvider policies={DEFAULT_POLICIES}>
        <Scrub size="card" />
      </PoliciesProvider>
    );

    const slider = screen.getByRole("slider");
    slider.setPointerCapture = mock();
    const getRectSpy = mock(
      () =>
        ({
          left: 0,
          width: 200,
          top: 0,
          height: 10,
          right: 200,
          bottom: 10,
          x: 0,
          y: 0,
          toJSON: () => ({}),
        }) as DOMRect
    );
    slider.getBoundingClientRect = getRectSpy;

    const fill = slider.querySelector("i") as HTMLElement;
    const playhead = slider.children[1] as HTMLSpanElement;

    fireEvent.pointerDown(slider, { pointerId: 1, clientX: 40 });
    expect(getRectSpy).toHaveBeenCalledTimes(1);
    expect(fill.style.scale).toBe("0.2000 1");
    expect(playhead.style.transform).toBe("translateX(20.0000%)");
    expect(slider.parentElement?.style.getPropertyValue("--v")).toBe("");
    expect(slider.hasAttribute("data-seeking")).toBe(true);

    // Multiple raw pointermoves in one frame: zero extra rect reads, one rAF.
    fireEvent.pointerMove(slider, { pointerId: 1, clientX: 80 });
    fireEvent.pointerMove(slider, { pointerId: 1, clientX: 120 });
    fireEvent.pointerMove(slider, { pointerId: 1, clientX: 150 });
    expect(getRectSpy).toHaveBeenCalledTimes(1);
    expect(rafQueue.size).toBe(1);
    expect(fill.style.scale).toBe("0.2000 1");

    flushRaf();
    expect(fill.style.scale).toBe("0.7500 1");
    expect(playhead.style.transform).toBe("translateX(75.0000%)");
    expect(slider.hasAttribute("data-seeking")).toBe(false);

    // Cancel with a pending rAF: cancels frame and does not seek.
    fireEvent.pointerMove(slider, { pointerId: 1, clientX: 180 });
    expect(rafQueue.size).toBe(1);
    fireEvent.pointerCancel(slider, { pointerId: 1, clientX: 180 });
    expect(cancelSpy).toHaveBeenCalledTimes(1);
    expect(rafQueue.size).toBe(0);
    expect(seekMock).not.toHaveBeenCalled();
    expect(getRectSpy).toHaveBeenCalledTimes(1);

    // Second drag ending with pointerUp reads rect once and seeks once.
    fireEvent.pointerDown(slider, { pointerId: 2, clientX: 20 });
    fireEvent.pointerMove(slider, { pointerId: 2, clientX: 60 });
    fireEvent.pointerMove(slider, { pointerId: 2, clientX: 100 });
    fireEvent.pointerUp(slider, { pointerId: 2, clientX: 100 });
    expect(getRectSpy).toHaveBeenCalledTimes(2);
    expect(seekMock).toHaveBeenCalledTimes(1);
    expect(seekMock).toHaveBeenCalledWith(60);

    // Unmount cancels any pending frame cleanly.
    fireEvent.pointerDown(slider, { pointerId: 3, clientX: 20 });
    fireEvent.pointerMove(slider, { pointerId: 3, clientX: 80 });
    expect(rafQueue.size).toBe(1);
    unmount();
    expect(rafQueue.size).toBe(0);
  });

  it("skips redundant leaf style and data-seeking mutations on unchanged frames", () => {
    render(
      <PoliciesProvider policies={DEFAULT_POLICIES}>
        <Scrub size="card" />
      </PoliciesProvider>
    );

    const slider = screen.getByRole("slider");
    const fill = slider.querySelector("i") as HTMLElement;
    const playhead = slider.children[1] as HTMLSpanElement;

    expect(latestProgressDraw).not.toBeNull();
    latestProgressDraw!(30);
    expect(fill.style.scale).toBe("0.2500 1");
    expect(playhead.style.transform).toBe("translateX(25.0000%)");

    const origToggle = slider.toggleAttribute.bind(slider);
    const toggleSpy = mock((name: string, force?: boolean) =>
      origToggle(name, force)
    );
    slider.toggleAttribute = toggleSpy;

    // Steady playback frame at the same fraction does not touch data-seeking.
    latestProgressDraw!(30);
    expect(toggleSpy).not.toHaveBeenCalled();

    // Keyboard seek starts glide: toggles data-seeking on once, then skips while active.
    fireEvent.keyDown(slider, { key: "ArrowRight" });
    latestProgressDraw!(35);
    latestProgressDraw!(35);
    expect(toggleSpy).toHaveBeenCalledTimes(1);
    expect(toggleSpy).toHaveBeenCalledWith("data-seeking", true);
  });
});
