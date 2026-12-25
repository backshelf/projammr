import { describe, expect, it } from "bun:test";
import { shareEntries } from "./share-playables";
import type { SharelinkTrack } from "@workspace/api/api";

const track = (trackAudio: SharelinkTrack["trackAudio"]): SharelinkTrack => ({
  id: 1,
  title: "Take Two",
  artists: [],
  trackAudio,
  artwork: null,
});

describe("shareEntries", () => {
  it("drops tracks with no audio and preserves null metadata instead of inventing values", () => {
    const entries = shareEntries("tok", [
      track({}),
      track({ id: 5, assetId: 9 }),
    ]);

    expect(entries).toHaveLength(1);
    expect(entries[0]?.version).toBeNull();
    expect(entries[0]?.createdAt).toBeNull();
    expect(entries[0]?.durationMs).toBeNull();
  });
});
