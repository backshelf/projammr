import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import { partial } from "@workspace/test/fixture";
import type {
  PlayerActions,
  PlayerSnapshot,
  PlayerStore,
} from "@/components/music-player/player-store";
import type { MusicPlayerTrack } from "@/components/music-player/types";
import { DEFAULT_LAB } from "@/lib/dsp/lab-settings";

type Shown = { action?: { label: string; onClick: () => void } };
const toast = mock<(message: string, options?: Shown) => void>();
mock.module("sonner", () => ({ toast }));

const { PlayerStoreContext } = await import("./player-hooks");
const { LabNotices } = await import("./LabNotices");

const track = (id: number) =>
  partial<MusicPlayerTrack>({
    ownerType: "track",
    ownerId: id,
    asset: { id, name: `${id}.wav`, assetPath: `./${id}` },
  });

const setLabBypass = mock();
let snapshot: PlayerSnapshot;
const listeners = new Set<() => void>();
const store = partial<PlayerStore>({
  subscribe: (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  getSnapshot: () => snapshot,
  getServerSnapshot: () => snapshot,
  actions: partial<PlayerActions>({ setLabBypass }),
});

const player = (
  id: number,
  { speed = 1, bypass = false, isPlaying = true } = {}
) =>
  partial<PlayerSnapshot>({
    current: track(id),
    isPlaying,
    lab: partial<PlayerSnapshot["lab"]>({
      settings: { ...DEFAULT_LAB, speed },
      bypass,
      targetLufs: -14,
    }),
  });
const now = (next: PlayerSnapshot) =>
  act(() => {
    snapshot = next;
    for (const listener of listeners) listener();
  });
const open = () =>
  render(
    <PlayerStoreContext value={store}>
      <LabNotices />
    </PlayerStoreContext>
  );
const said = () => toast.mock.calls.map(([message]) => message);

beforeEach(() => {
  toast.mockClear();
  setLabBypass.mockClear();
});
afterEach(cleanup);

describe("LabNotices", () => {
  it("offers a Lab left off by a reload at the first play, not before", () => {
    snapshot = player(1, { speed: 1.15, bypass: true, isPlaying: false });
    open();
    expect(toast).not.toHaveBeenCalled();

    now(player(1, { speed: 1.15, bypass: true }));
    expect(said()[0]).toContain("Lab off: 1.15×");
    toast.mock.calls[0]?.[1]?.action?.onClick();
    expect(setLabBypass).toHaveBeenCalledWith(false);
  });

  it("asks once when the Lab carries on to another track", () => {
    snapshot = player(1);
    open();
    now(player(1, { speed: 1.15 }));
    expect(toast).not.toHaveBeenCalled();

    now(player(2, { speed: 1.15 }));
    expect(said()).toHaveLength(1);
    expect(said()[0]).toContain("Lab on: 1.15×");
    toast.mock.calls[0]?.[1]?.action?.onClick();
    expect(setLabBypass).toHaveBeenCalledWith(true);

    now(player(3, { speed: 1.15 }));
    expect(said()).toHaveLength(1);
  });
});
