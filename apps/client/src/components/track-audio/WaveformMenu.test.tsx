import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import { MotionProvider } from "@workspace/ui/components/motion-provider";
import type { ReactNode } from "react";

const compose = mock();
mock.module("@/components/track-audio/TrackAudioContext", () => ({
  useTrackAudio: () => ({ compose, composerRef: { current: null } }),
}));
mock.module("@/actions/comments", () => ({
  createComment: mock(),
  deleteComment: mock(),
  getCommentsForTarget: mock(),
  reopenComment: mock(),
  resolveComment: mock(),
  updateComment: mock(),
}));
const copied = mock(async () => true);
mock.module("@/components/copy-text/CopyTextProvider", () => ({
  useCopyText: () => copied,
  CopyTextProvider: ({ children }: { children: ReactNode }) => children,
}));

const { WAVE_SURFACE } = await import("@/components/track/TrackWaveform");
const { WaveformMenu } = await import("./WaveformMenu");

const seek = mock();
const ORIGIN = "http://localhost";
type HappyWindow = { happyDOM: { setURL(url: string): void } };

beforeEach(() => {
  (window as unknown as HappyWindow).happyDOM.setURL(ORIGIN);
  for (const spy of [compose, copied, seek]) spy.mockClear();
});
afterEach(cleanup);

/** A two hundred second wave, two hundred pixels wide, starting at 100. */
function wave(offsetSeconds?: number) {
  render(
    <MotionProvider>
      <WaveformMenu
        projectId={5}
        trackId={10}
        version={3}
        durationSeconds={200}
        offsetSeconds={offsetSeconds}
        getSeconds={() => 42.7}
      >
        <button type="button" {...{ [WAVE_SURFACE]: "" }} onClick={seek}>
          Wave
        </button>
      </WaveformMenu>
    </MotionProvider>
  );
  const surface = screen.getByRole("button", { name: "Wave" });
  surface.getBoundingClientRect = () =>
    ({ left: 100, width: 200, top: 0, height: 40 }) as DOMRect;
  return surface;
}

const rightClick = (surface: HTMLElement, clientX: number) => {
  fireEvent.pointerDown(surface, { clientX, button: 2 });
  fireEvent.contextMenu(surface, { clientX, button: 2 });
};

describe("WaveformMenu", () => {
  it("writes about the point that was pressed", async () => {
    rightClick(wave(), 250);
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Comment at 2:30" })
    );
    expect(compose).toHaveBeenCalledWith(150_000);
  });

  it("names the time in the version heard when the wave is on another one's clock", async () => {
    rightClick(wave(-10), 250);
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Comment at 2:20" })
    );
    expect(compose).toHaveBeenCalledWith(140_000);
  });

  it("copies a link to that point in that version", async () => {
    rightClick(wave(), 175);
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Copy link to 1:15" })
    );
    expect(copied).toHaveBeenCalledWith(
      new URL("/project/5/track/10?version=3&t=75", ORIGIN).toString(),
      expect.anything()
    );
  });

  it("means the playhead when it is opened from the keyboard", async () => {
    const surface = wave();
    fireEvent.pointerDown(surface, { clientX: 250 });
    fireEvent.keyDown(surface, { key: "ContextMenu" });
    fireEvent.contextMenu(surface, { clientX: 200 });
    expect(
      await screen.findByRole("menuitem", { name: "Comment at 0:42" })
    ).toBeTruthy();
  });

  it("does not seek on the click that ends a long press, and does on the next one", async () => {
    const surface = wave();
    rightClick(surface, 250);
    await screen.findByRole("menu");
    fireEvent.click(surface);
    expect(seek).not.toHaveBeenCalled();

    fireEvent.pointerDown(surface, { clientX: 120 });
    fireEvent.click(surface);
    expect(seek).toHaveBeenCalledTimes(1);
  });
});
