import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import type { ReactNode } from "react";
import type { TrackAudioWithAsset } from "@workspace/api/api";
import { partial } from "@workspace/test/fixture";
import type {
  PlayerActions,
  PlayerSnapshot,
  PlayerStore,
} from "@/components/music-player/player-store";
import type { MusicPlayerTrack } from "@/components/music-player/types";

const version = (n: number) =>
  partial<TrackAudioWithAsset>({
    id: n,
    version: n,
    asset: partial<TrackAudioWithAsset["asset"]>({ id: n, name: `v${n}.wav` }),
  });
mock.module("@/lib/browser-api", () => ({
  browserApi: {
    GET: async () => ({ data: [version(1), version(2), version(3)] }),
  },
}));

const { PlayerStoreContext } =
  await import("@/components/music-player/player-hooks");
const { useVersionSwitch } = await import("./use-version-switch");

const playable = (n: number) =>
  partial<MusicPlayerTrack>({
    ownerType: "track",
    ownerId: 9,
    asset: { id: n, name: `v${n}.wav`, assetPath: `./v${n}` },
  });

const playAt = mock();
const swapCompare = mock();
let compare: PlayerSnapshot["compare"] = null;
const store = partial<PlayerStore>({
  getSnapshot: () => partial<PlayerSnapshot>({ current: playable(2), compare }),
  getProgress: () => 30,
  actions: partial<PlayerActions>({ playAt, swapCompare }),
});
const wrapper = ({ children }: { children: ReactNode }) => (
  <PlayerStoreContext value={store}>{children}</PlayerStoreContext>
);

afterEach(() => {
  compare = null;
  playAt.mockClear();
  swapCompare.mockClear();
});

async function choose(heard: number, wanted: number) {
  const { result } = renderHook(() => useVersionSwitch(playable(heard), true), {
    wrapper,
  });
  await waitFor(() => expect(result.current.available).toBe(true));
  result.current.select(wanted);
}

describe("useVersionSwitch", () => {
  it("plays another version from where the playing one had got to", async () => {
    await choose(2, 3);
    expect(playAt.mock.calls[0]?.[0].asset.id).toBe(3);
    expect(playAt.mock.calls[0]?.[1]).toBe(30);
  });

  it("swaps to the other side of a comparison rather than ending it", async () => {
    compare = partial<NonNullable<PlayerSnapshot["compare"]>>({
      phase: "ready",
      active: "b",
      b: playable(1),
    });
    await choose(1, 2);
    expect(swapCompare).toHaveBeenCalledTimes(1);
    expect(playAt).not.toHaveBeenCalled();
  });
});
