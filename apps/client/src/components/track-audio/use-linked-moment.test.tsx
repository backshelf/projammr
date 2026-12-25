import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import type { MusicPlayerTrack } from "@/components/music-player/types";
import * as nextNavigation from "next/navigation";

let search = "";
mock.module("next/navigation", () => ({
  ...nextNavigation,
  useSearchParams: () => new URLSearchParams(search),
}));
const cue = mock();
const actions = { cue };
mock.module("@/components/music-player/player-hooks", () => ({
  usePlayerActions: () => actions,
}));

const { useLinkedMoment } = await import("./use-linked-moment");

const playable = (id: number) => ({ asset: { id } }) as MusicPlayerTrack;

beforeEach(() => cue.mockClear());
afterEach(cleanup);

const mount = (version: number, id: number) =>
  renderHook(
    (props: { version: number; id: number }) =>
      useLinkedMoment(playable(props.id), props.version),
    { initialProps: { version, id } }
  );

describe("useLinkedMoment", () => {
  it("cues the version at the linked moment once, however the listener moves on", () => {
    search = "version=3&t=74&comment=8";
    const { rerender } = mount(3, 30);
    expect(cue).toHaveBeenCalledTimes(1);
    expect(cue.mock.calls[0]).toEqual([playable(30), 74]);

    rerender({ version: 2, id: 20 });
    expect(cue).toHaveBeenCalledTimes(1);

    search = "version=2&t=9&comment=7";
    rerender({ version: 2, id: 20 });
    expect(cue).toHaveBeenLastCalledWith(playable(20), 9);
  });

  it("does nothing without a moment, or for a version that is not there to show", () => {
    search = "version=3&comment=8";
    mount(3, 30);
    search = "version=9&t=74";
    mount(3, 30);
    search = "version=3&t=soon";
    mount(3, 30);
    expect(cue).not.toHaveBeenCalled();
  });
});
