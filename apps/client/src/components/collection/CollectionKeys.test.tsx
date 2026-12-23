import { afterEach, describe, expect, it, mock } from "bun:test";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { MotionProvider } from "@workspace/ui/components/motion-provider";

mock.module("@/components/music-player/player-hooks", () => ({
  useCurrentTrack: () => null,
  useIsPlaying: () => false,
}));

const { CollectionKeys } = await import("./CollectionKeys");

afterEach(cleanup);

describe("CollectionKeys pointer hit targets", () => {
  it("expands spaced dots to 24px without rendering an extra track list", () => {
    render(
      <MotionProvider>
        <CollectionKeys
          keys={[
            { id: 1, title: "North", key: "C major" },
            { id: 2, title: "South", key: "F# major" },
          ]}
          tempo={{
            min: 120,
            max: 128,
            median: 124,
            measured: 2,
            tracks: [
              { id: 1, title: "North", bpm: 120 },
              { id: 2, title: "South", bpm: 128 },
            ],
          }}
        />
      </MotionProvider>
    );

    const north = screen.getByRole("button", { name: /North/ });
    const south = screen.getByRole("button", { name: /South/ });
    expect(north.className).toContain("hit-target-24");
    expect(south.className).toContain("hit-target-24");
    expect(screen.queryByRole("list", { name: "Track keys" })).toBeNull();
  });

  it("provides an equivalent accessible track-key list when dots cluster within 24px", () => {
    render(
      <MotionProvider>
        <CollectionKeys
          keys={[
            { id: 1, title: "Cluster One", key: "C major" },
            { id: 2, title: "Cluster Two", key: "C major" },
            { id: 3, title: "Isolated", key: "F# major" },
          ]}
          tempo={{
            min: 110,
            max: 124,
            median: 117,
            measured: 2,
            tracks: [
              { id: 1, title: "Cluster One", bpm: 110 },
              { id: 2, title: "Cluster Two", bpm: 124 },
            ],
          }}
        />
      </MotionProvider>
    );

    const clusterOne = screen.getByRole("button", { name: /Cluster One/ });
    const clusterTwo = screen.getByRole("button", { name: /Cluster Two/ });
    const isolated = screen.getByRole("button", { name: /Isolated/ });
    expect(clusterOne.className).not.toContain("hit-target-24");
    expect(clusterTwo.className).not.toContain("hit-target-24");
    expect(isolated.className).toContain("hit-target-24");

    const summary = screen.getByText("Track keys (3)");
    expect(summary.className).toContain("min-h-6");
    const list = screen.getByRole("list", { name: "Track keys", hidden: true });
    expect(list.textContent).toContain("Cluster One");
    expect(list.textContent).toContain("Cluster Two");
    expect(list.textContent).toContain("Isolated");
  });
});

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
