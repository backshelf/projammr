import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import { DEFAULT_POLICIES } from "@/lib/policies/policies";
import { PoliciesProvider } from "@/lib/policies/provider";

const seekMock = mock();

mock.module("@/components/music-player/player-hooks", () => ({
  useDuration: () => 120,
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
});
