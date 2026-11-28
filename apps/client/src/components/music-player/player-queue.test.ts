import { describe, expect, it } from "bun:test";

import type { MusicPlayerTrack } from "@/components/music-player/types";

import * as Q from "./player-queue";

const track = (id: number) =>
  ({ asset: { id }, title: `t${id}` }) as unknown as MusicPlayerTrack;

const keysOf = (q: Q.Queue) => Q.upcoming(q).map((e) => e.key);
const idsOf = (q: Q.Queue) => Q.upcoming(q).map((e) => e.track.asset.id);

describe("player-queue", () => {
  it("keeps entry keys stable across removals and reorders even as qIndex shifts", () => {
    const q = Q.replace([track(1), track(2), track(3), track(4)], 0, false);
    const removed = Q.removeAt(q, 2);
    expect(idsOf(removed)).toEqual([2, 4]);
    expect(keysOf(removed)).toEqual([1, 3]);
    expect(Q.upcoming(removed).map((e) => e.qIndex)).toEqual([1, 2]);

    const moved = Q.moveItem(
      Q.replace([track(1), track(2), track(3)], 0, false),
      1,
      2
    );
    expect(idsOf(moved)).toEqual([3, 2]);
    expect(keysOf(moved)).toEqual([2, 1]);
  });

  it("allocates monotonic fresh keys on append, insertNext, and after emptying", () => {
    const q = Q.append(Q.replace([track(1)], 0, false), [track(1), track(1)]);
    expect(keysOf(q)).toEqual([1, 2]);
    expect(Q.insertNext(q, [track(9)]).keys).toEqual([0, 1, 2, 3]);

    const emptied = Q.removeAt(Q.replace([track(1)], 0, false), 0);
    expect(emptied.tracks).toEqual([]);
    expect(Q.append(emptied, [track(2)]).keys).toEqual([1]);
  });

  it("withCurrent replaces the playing track in place and leaves an empty queue alone", () => {
    const queue = Q.replace([track(1), track(2), track(3)], 1, false);
    const next = Q.withCurrent(queue, track(9));

    expect(Q.current(next)?.asset.id).toBe(9);
    expect(next.keys).toEqual(queue.keys);
    expect(Q.upcoming(next).map((entry) => entry.track.asset.id)).toEqual([3]);
    expect(Q.withCurrent(Q.empty, track(9))).toBe(Q.empty);
  });
});
