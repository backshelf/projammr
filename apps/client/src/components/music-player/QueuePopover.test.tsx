import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import type { MusicPlayerTrack } from "@/components/music-player/types";
import { DEFAULT_FEEDBACK } from "@/lib/policies/shell";
import { MotionProvider } from "@workspace/ui/components/motion-provider";

const setOpen = mock();
const setView = mock();

mock.module("server-only", () => ({}));
mock.module("next/navigation", () => ({
  usePathname: () => "/project/1",
  useParams: () => ({ projectId: "1" }),
  useRouter: () => ({ push: mock(), replace: mock() }),
}));
mock.module("@/components/music-player/now-playing-context", () => ({
  useNowPlaying: () => ({ open: false, view: "player", setOpen, setView }),
  useNowPlayingOpen: () => false,
  useCloseNowPlaying: () => mock(),
}));
mock.module("@/components/commands/provider", () => ({
  useCommandScope: () => {},
  useInCommandRegistry: () => false,
  useCommandKey: () => undefined,
}));

type Shown = {
  message: string;
  options?: {
    duration?: number;
    action?: { label: string; onClick: () => void };
  };
};
const shown: Shown[] = [];
mock.module("sonner", () => ({
  toast: Object.assign(mock(), {
    success: (message: string, options?: Shown["options"]) =>
      void shown.push({ message, options }),
    error: mock(),
    dismiss: mock(),
  }),
}));

const collectionToPlayable = mock(
  async (): Promise<MusicPlayerTrack[] | null> => null
);
const playTrack = { ...(await import("@/components/music-player/play-track")) };
mock.module("@/components/music-player/play-track", () => ({
  ...playTrack,
  collectionToPlayable,
}));

const { createPlayerStore } =
  await import("@/components/music-player/player-store");
const { silentEngine } =
  await import("@/components/music-player/player-engine");
const { PlayerStoreContext } =
  await import("@/components/music-player/player-hooks");
const { QueuePopover } = await import("@/components/music-player/QueuePopover");
const { QueueNotices } = await import("@/components/music-player/QueueNotices");

const track = (
  id: number,
  extra: Partial<MusicPlayerTrack> = {}
): MusicPlayerTrack => ({
  title: `Track ${id}`,
  ownerType: "track",
  ownerId: id,
  metadataResolved: true,
  asset: { id, name: `take-${id}.wav`, assetPath: `take-${id}.wav` },
  trackAudio: { id: 100 + id, version: 1, isPrimary: true },
  ...extra,
});

function mount() {
  const store = createPlayerStore({
    createEngine: () => silentEngine,
    persist: null,
  });
  render(
    <MotionProvider>
      <PlayerStoreContext value={store}>
        <QueueNotices />
        <QueuePopover>
          <button type={"button"}>Queue</button>
        </QueuePopover>
      </PlayerStoreContext>
    </MotionProvider>
  );
  const ids = () => {
    const { current, upcoming } = store.getSnapshot();
    return [current, ...upcoming.map((entry) => entry.track)].map(
      (item) => item?.asset.id
    );
  };
  return { store, ids };
}

const openPopover = async () => {
  fireEvent.click(screen.getByRole("button", { name: "Queue" }));
  return screen.findByRole("dialog", { name: "Up next" });
};

afterEach(() => {
  cleanup();
  shown.length = 0;
  setOpen.mockClear();
  setView.mockClear();
});

describe("QueuePopover", () => {
  it("opens with the focus on itself, so the next key press cannot clear the queue", async () => {
    const { store } = mount();
    act(() => store.actions.playNow([track(1), track(2)]));

    const popover = await openPopover();
    await waitFor(() => expect(document.activeElement).toBe(popover));
  });

  it("clears what is upcoming with a way back, and has nothing to clear without any", async () => {
    const { store, ids } = mount();
    act(() => store.actions.playNow([track(1), track(2), track(3)]));
    await openPopover();

    const clear = screen.getByRole<HTMLButtonElement>("button", {
      name: "Clear",
    });
    fireEvent.click(clear);
    expect(ids()).toEqual([1]);
    expect(clear.disabled).toBe(true);
    expect(shown.at(-1)).toMatchObject({
      message: "Queue cleared",
      options: { duration: DEFAULT_FEEDBACK.undoWindowMs },
    });

    act(() => shown.at(-1)?.options?.action?.onClick());
    expect(ids()).toEqual([1, 2, 3]);
  });

  it("offers the rest of a track's collection only when it is not what is playing", async () => {
    const onEp = { collectionId: 5, album: "Longshore" };
    const { store, ids } = mount();
    act(() => store.actions.playNow([track(1, onEp)]));
    collectionToPlayable.mockResolvedValueOnce([
      track(1, onEp),
      track(2, onEp),
    ]);
    await openPopover();

    fireEvent.click(
      screen.getByRole("button", { name: "Play the rest of Longshore" })
    );
    await waitFor(() => expect(ids()).toEqual([1, 2]));
    expect(store.getSnapshot().origin?.name).toBe("Longshore");

    act(() => store.actions.clearUpcoming());
    expect(
      screen.queryByRole("button", { name: "Play the rest of Longshore" })
    ).toBeNull();
  });
});

describe("QueueNotices", () => {
  it("confirms what was queued, with the way to Up next", () => {
    const { store } = mount();
    act(() => store.actions.enqueue([track(1)]));
    act(() => store.actions.playNext([track(2), track(3)]));
    expect(shown.map((toast) => toast.message)).toEqual([
      "Added to queue",
      "Playing 2 tracks next",
    ]);

    shown[0]?.options?.action?.onClick();
    expect(setView).toHaveBeenCalledWith("queue");
    expect(setOpen).toHaveBeenCalledWith(true);
  });

  it("offers back a queue the listener built when Play replaces it", () => {
    const { store, ids } = mount();
    act(() => store.actions.enqueue([track(1), track(2)]));
    act(() => store.actions.playNow([track(3)]));
    expect(shown.at(-1)?.message).toBe("Your queue was replaced");

    act(() => shown.at(-1)?.options?.action?.onClick());
    expect(ids()).toEqual([1, 2]);
  });
});
