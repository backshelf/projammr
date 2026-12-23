import { afterEach, describe, expect, it, mock } from "bun:test";
import {
  act,
  cleanup,
  fireEvent,
  render,
  waitFor,
} from "@testing-library/react";
import { MotionProvider } from "@workspace/ui/components/motion-provider";

mock.module("@/components/music-player/player-hooks", () => ({
  useCurrentTrack: () => null,
  useIsPlaying: () => false,
}));

const { CollectionKeys } = await import("./CollectionKeys");

afterEach(cleanup);

const KEYS = [
  { id: 1, title: "Midnight Drive", key: "G major" },
  { id: 2, title: "Harbour Fog", key: "E minor" },
] as const;

const TEMPO = {
  tracks: [
    { id: 1, title: "Midnight Drive", bpm: 120 },
    { id: 2, title: "Harbour Fog", bpm: 98 },
  ],
  min: 98,
  max: 120,
  median: 109,
  measured: 2,
};

function renderKeys() {
  return render(
    <MotionProvider>
      <CollectionKeys keys={KEYS} tempo={TEMPO} />
    </MotionProvider>
  );
}

const floatingNote = () =>
  document.body.querySelector<HTMLElement>('[role="presentation"]');

describe("CollectionKeys", () => {
  it("keeps FloatingNote open when pointer moves from a dot onto the note, and closes after leaving both", async () => {
    const { getByRole } = renderKeys();
    const dot = getByRole("button", { name: /Midnight Drive/ });

    fireEvent.pointerEnter(dot);
    const note = await waitFor(() => floatingNote()!);
    expect(note.textContent).toContain("Midnight Drive");

    fireEvent.pointerLeave(dot);
    fireEvent.pointerEnter(note);
    await new Promise((resolve) => setTimeout(resolve, 160));
    expect(floatingNote()).not.toBeNull();

    fireEvent.pointerLeave(note);
    await waitFor(() => expect(floatingNote()).toBeNull());
  });

  it("dismisses FloatingNote on Escape without blurring the focused dot button", async () => {
    const { getByRole } = renderKeys();
    const dot = getByRole("button", { name: /Harbour Fog/ });

    act(() => dot.focus());
    const note = await waitFor(() => floatingNote()!);
    expect(note.textContent).toContain("Harbour Fog");
    expect(document.activeElement).toBe(dot);

    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(floatingNote()).toBeNull());
    expect(document.activeElement).toBe(dot);
  });
});
