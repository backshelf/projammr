import { describe, expect, it } from "bun:test";
import { posterCover, shareMetadata } from "./share-metadata";
import type { Sharelink, SharelinkTrack } from "@workspace/api/api";

const track = (
  id: number,
  trackAudio: SharelinkTrack["trackAudio"],
  withArtwork: boolean
): SharelinkTrack => ({
  id,
  title: `Track ${id}`,
  artists: [],
  trackAudio,
  artwork: withArtwork
    ? { assetPath: "art.jpg", accentHue: null, accentChroma: null }
    : null,
});

const share = (
  tracks: SharelinkTrack[],
  overrides: Partial<Sharelink> = {}
): Sharelink =>
  ({
    token: "tok",
    entityType: "collection",
    title: "Demo EP",
    by: "Marlo",
    tracks,
    ...overrides,
  }) as Sharelink;

describe("shareMetadata", () => {
  it("sets noindex/nofollow, metadataBase, and omits images so the poster route is used", () => {
    const sharelink = share([track(1, { id: 5, assetId: 9 }, true)]);
    const metadata = shareMetadata(sharelink, "https://a.test");

    expect(metadata.title).toBe("Demo EP by Marlo");
    expect(metadata.openGraph?.title).toBe("Demo EP by Marlo");
    expect(metadata.robots).toEqual({ index: false, follow: false });
    expect(String(metadata.metadataBase)).toBe("https://a.test/");
    expect(metadata.openGraph).not.toHaveProperty("images");
    expect(metadata.twitter).not.toHaveProperty("images");
  });
});

describe("posterCover", () => {
  it("picks the first playable track's artwork and returns null if that entry has none or nothing is playable", () => {
    expect(
      posterCover(
        share([
          track(1, {}, true),
          track(2, { id: 7, assetId: 1 }, true),
          track(3, { id: 8, assetId: 2 }, true),
        ])
      )
    ).toEqual({ trackAudioId: 7 });

    expect(
      posterCover(
        share([
          track(1, { id: 7, assetId: 1 }, false),
          track(2, { id: 8, assetId: 2 }, true),
        ])
      )
    ).toBeNull();

    expect(posterCover(share([track(1, {}, true)]))).toBeNull();
  });
});
