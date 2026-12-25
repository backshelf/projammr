import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";

const toggle = mock(async () => {});
let isLoaded = false;
mock.module("@/components/music-player/use-playback", () => ({
  usePlayback: () => ({
    isLoaded,
    showPause: isLoaded,
    loading: false,
    playsOn: false,
    toggle,
    playInContext: mock(),
    queueNext: mock(),
    queueLast: mock(),
  }),
}));

const { PlayAffordance } = await import("./PlayAffordance");

afterEach(() => {
  cleanup();
  toggle.mockClear();
  isLoaded = false;
});

describe("PlayAffordance with nothing to play", () => {
  it("stays in place, disabled, with no queue menu", () => {
    render(<PlayAffordance kind="collection" id={3} title="LP" noAudio />);

    const play = screen.getByRole("button", { name: "Play LP" });
    expect(play.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(play);
    expect(toggle).not.toHaveBeenCalled();
    expect(
      screen.queryByRole("button", { name: "Playback options" })
    ).toBeNull();
  });

  it("still pauses what is loaded", () => {
    isLoaded = true;
    render(<PlayAffordance kind="track" id={1} title="Intro" noAudio />);

    fireEvent.click(screen.getByRole("button", { name: "Pause Intro" }));
    expect(toggle).toHaveBeenCalledTimes(1);
  });
});
