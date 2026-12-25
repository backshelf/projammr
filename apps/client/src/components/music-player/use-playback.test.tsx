import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import type { ReactNode } from "react";
import type { MusicPlayerTrack } from "@/components/music-player/types";
import type { TrackListQuery } from "@/lib/client-api";
import { DEFAULT_PLAYBACK, type PlaybackPolicy } from "@/lib/policies/playback";

const playNow = mock();
const enqueue = mock();
mock.module("@/components/music-player/player-hooks", () => ({
  usePlayerActions: () => ACTIONS,
  useIsCurrent: () => false,
  useIsPlaying: () => false,
}));
const ACTIONS = { playNow, enqueue, playNext: mock(), togglePlay: mock() };

let policy: PlaybackPolicy = DEFAULT_PLAYBACK;
mock.module("@/lib/policies/provider", () => ({
  usePlaybackPolicy: () => policy,
}));

const toastError = mock();
mock.module("sonner", () => ({
  toast: Object.assign(mock(), { error: toastError }),
}));

const track = (id: number, version = 1): MusicPlayerTrack => ({
  asset: { id: id * 10 + version, name: `${id}.wav`, assetPath: `./${id}` },
  ownerType: "track",
  ownerId: id,
  collectionId: 5,
  album: "Tidal",
  trackAudio: { id: id * 10 + version, version, isPrimary: version === 1 },
});
const file = (id: number): MusicPlayerTrack => ({
  asset: { id: 900 + id, name: "demo.wav", assetPath: "./demo" },
  ownerType: "track",
  ownerId: id,
});

type Listing = { items: MusicPlayerTrack[]; start: number } | null;
let listing: Listing = null;
let single: MusicPlayerTrack[] | null = null;
const tracksToPlayable = mock<
  (
    projectId: number,
    version: string,
    of: { query: TrackListQuery; ids?: readonly number[]; from?: number }
  ) => Promise<Listing>
>(async () => listing);
const collectionToPlayable = mock(async () => [track(1), track(2), track(3)]);
mock.module("@/components/music-player/play-track", () => ({
  tracksToPlayable,
  collectionToPlayable,
  trackToPlayable: async () => single,
}));

const { usePlayback } = await import("./use-playback");
const { FixedPlayList, TrackPlayList, usePlayList } =
  await import("./PlayList");

let query: TrackListQuery = {};
const inList = ({ children }: { children: ReactNode }) => (
  <TrackPlayList projectId={7} query={() => query}>
    {children}
  </TrackPlayList>
);

afterEach(() => {
  policy = DEFAULT_PLAYBACK;
  listing = null;
  single = null;
  query = {};
  for (const fn of [
    playNow,
    enqueue,
    toastError,
    tracksToPlayable,
    collectionToPlayable,
  ])
    fn.mockClear();
});

const play = async (
  subject: Parameters<typeof usePlayback>[0],
  wrapper?: typeof inList
) => {
  const { result } = renderHook(() => usePlayback(subject), { wrapper });
  await act(async () => result.current.toggle());
  return result;
};

describe("playing a row of a list", () => {
  it("carries on down the list as it is sorted and filtered when it is pressed", async () => {
    listing = { items: [track(3), track(1), track(2)], start: 1 };
    const { result } = renderHook(() => usePlayback({ kind: "track", id: 1 }), {
      wrapper: inList,
    });
    query = { sort: "title.desc", q: "demo" };
    await act(async () => result.current.toggle());

    expect(tracksToPlayable.mock.calls[0]?.[2]).toEqual({
      query: { sort: "title.desc", q: "demo" },
      from: 1,
    });
    expect(playNow.mock.calls).toEqual([[listing.items, 1, null]]);
    expect(result.current.playsOn).toBe(true);
  });

  it("plays a track with only an attached file in its own place in the list", async () => {
    listing = { items: [track(1), track(3)], start: 1 };
    single = [file(2)];
    await play({ kind: "track", id: 2 }, inList);
    expect(playNow.mock.calls).toEqual([
      [[track(1), file(2), track(3)], 1, null],
    ]);
  });

  it("does not play some other track when the row has no audio", async () => {
    listing = { items: [track(1), track(3)], start: 1 };
    await play({ kind: "track", id: 2 }, inList);
    expect(playNow).not.toHaveBeenCalled();
  });

  it("plays a track the filters no longer match by itself", async () => {
    listing = { items: [track(1), track(3)], start: 0 };
    single = [track(2)];
    await play({ kind: "track", id: 2 }, inList);
    expect(playNow.mock.calls).toEqual([[[track(2)]]]);
  });

  it("plays the row alone where the listener asked for that", async () => {
    policy = { ...DEFAULT_PLAYBACK, rowPlayContext: "track" };
    single = [track(2)];
    const result = await play({ kind: "track", id: 2 }, inList);
    expect(tracksToPlayable).not.toHaveBeenCalled();
    expect(playNow.mock.calls).toEqual([[[track(2)], 0, null]]);
    expect(result.current.playsOn).toBe(false);
  });

  it("plays the version the row shows, then the rest", async () => {
    const items = [track(1, 2), track(2, 4)];
    await play({ kind: "track", id: 1, playable: items[0] }, ({ children }) => (
      <FixedPlayList items={items}>{children}</FixedPlayList>
    ));
    expect(playNow.mock.calls).toEqual([[items, 0, null]]);
  });
});

describe("playing a collection", () => {
  it("says which collection the queue came from, by name", async () => {
    await play({ kind: "collection", id: 5, title: "Tidal (EP)" });
    expect(playNow.mock.calls[0]?.[2]).toEqual({
      collectionId: 5,
      name: "Tidal (EP)",
    });
  });

  it("starts at the pressed track, on the version the page is showing", async () => {
    await play({
      kind: "track",
      id: 2,
      collectionId: 5,
      playable: track(2, 9),
    });
    expect(playNow.mock.calls).toEqual([
      [
        [track(1), track(2, 9), track(3)],
        1,
        { collectionId: 5, name: "Tidal" },
      ],
    ]);
  });
});

describe("playing a whole list", () => {
  it("plays from the top, and queues only what is picked", async () => {
    listing = { items: [track(3), track(1)], start: 0 };
    const { result } = renderHook(usePlayList, { wrapper: inList });
    await act(async () => result.current?.play());
    await act(async () => result.current?.enqueue([3, 1]));
    expect(playNow.mock.calls).toEqual([[listing.items, 0, null]]);
    expect(tracksToPlayable.mock.calls[1]?.[2]?.ids).toEqual([3, 1]);
    expect(enqueue.mock.calls).toEqual([[listing.items]]);
  });

  it("says so when nothing in it has audio, and leaves the queue alone", async () => {
    listing = { items: [], start: 0 };
    const { result } = renderHook(usePlayList, { wrapper: inList });
    await act(async () => result.current?.play());
    expect(playNow).not.toHaveBeenCalled();
    expect(toastError).toHaveBeenCalledTimes(1);
  });
});
