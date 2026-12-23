import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import { DEFAULT_POLICIES } from "@/lib/policies/policies";
import { PoliciesProvider } from "@/lib/policies/provider";

const seekMock = mock();
let mockDuration = 120;

mock.module("@/components/music-player/player-hooks", () => ({
  useDuration: () => mockDuration,
  useMusicPlayerStore: () => ({
    getProgress: () => 30,
    subscribeProgress: () => () => {},
  }),
  usePlayerActions: () => ({ seek: seekMock }),
  useProgressFrames: () => {},
  writeAttribute: () => {},
  writeText: () => {},
}));

const { Scrub } = await import("./Scrub");

beforeEach(() => {
  seekMock.mockClear();
  mockDuration = 120;
});

afterEach(() => {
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
});
