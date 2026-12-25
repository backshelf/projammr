import { beforeEach, describe, expect, it, mock } from "bun:test";
import { partial } from "@workspace/test/fixture";
import type {
  Asset,
  CollectionPrimaryAudios,
  PlayableTrackAudio,
  PlayableTracks,
} from "@workspace/api/api";
import type { VersionToPlay } from "@/lib/policies/playback";

const getAudios = mock<(trackId: number) => Promise<PlayableTrackAudio[]>>();
const getAttachments = mock<(trackId: number) => Promise<Asset[]>>();
const getCollectionAudios =
  mock<
    (
      collectionId: number,
      version: VersionToPlay
    ) => Promise<CollectionPrimaryAudios>
  >();
const getPlayable =
  mock<
    (projectId: number, query: { ids?: string }) => Promise<PlayableTracks>
  >();
const toastError = mock();

mock.module("@/lib/client-api", () => ({
  clientGetTrackAudios: getAudios,
  clientGetTrackAttachments: getAttachments,
  clientGetCollectionPrimaryAudios: getCollectionAudios,
  clientGetPlayableTracks: getPlayable,
}));
mock.module("sonner", () => ({
  toast: Object.assign(mock(), { error: toastError }),
}));

const {
  audioToPlayable,
  chooseVersion,
  collectionToPlayable,
  tracksToPlayable,
  trackToPlayable,
} = await import("./play-track");
const { DEFAULT_PLAYBACK } = await import("@/lib/policies/playback");

const version = (
  id: number,
  n: number,
  isPrimary = false,
  lufs: number | null = null
) =>
  partial<PlayableTrackAudio>({
    id,
    version: n,
    isPrimary,
    lufs,
    asset: partial<Asset>({
      id: 100 + id,
      name: `v${n}.wav`,
      assetPath: `./v${n}.wav`,
    }),
    owner: null,
  });

const attachment = partial<Asset>({
  id: 900,
  name: "bounce.wav",
  assetPath: "./bounce.wav",
  createdAt: "2026-09-01T00:00:00Z",
});

beforeEach(() => {
  getAudios.mockReset();
  getAttachments.mockReset();
  getCollectionAudios.mockReset();
  toastError.mockReset();
});

describe("audioToPlayable", () => {
  it("preserves lufs on trackAudio for normalization, LUFS meter, and A/B loudness matching", () => {
    const playable = audioToPlayable(7, version(2, 3, true, -9.4), "Kindling");
    expect(playable.trackAudio).toEqual({
      id: 2,
      version: 3,
      isPrimary: true,
      lufs: -9.4,
    });

    const unmeasured = audioToPlayable(7, version(3, 4, false, null));
    expect(unmeasured.trackAudio?.lufs).toBeNull();
  });
});

describe("chooseVersion", () => {
  it("picks primary by default, falls back to highest when none is primary, and picks highest for latest", () => {
    const audios = [version(1, 1), version(2, 3, true), version(3, 4)];
    expect(chooseVersion(audios, DEFAULT_PLAYBACK.versionToPlay).id).toBe(2);
    expect(chooseVersion([version(1, 1), version(3, 4)], "primary").id).toBe(3);
    expect(chooseVersion(audios, "latest").id).toBe(3);
  });
});

describe("collectionToPlayable", () => {
  const row = (trackId: number, audioId: number, n: number) => ({
    ...partial<Asset>({ id: 100 + audioId, name: `v${n}.wav` }),
    trackId,
    trackNumber: trackId,
    trackAudio: { id: audioId, version: n, isPrimary: n === 1, lufs: null },
    owner: null,
  });

  it("forwards versionToPlay policy and maps each track's server-selected audio", async () => {
    getCollectionAudios.mockResolvedValue([row(7, 2, 2), row(8, 3, 1)]);

    const items = await collectionToPlayable(3, "latest");

    expect(getCollectionAudios).toHaveBeenCalledWith(3, "latest");
    expect(items?.map((item) => [item.ownerId, item.trackAudio?.id])).toEqual([
      [7, 2],
      [8, 3],
    ]);

    await collectionToPlayable(3, "primary");
    expect(getCollectionAudios).toHaveBeenLastCalledWith(3, "primary");
  });
});

describe("tracksToPlayable", () => {
  it("asks for a long selection in parts and keeps it in order", async () => {
    getPlayable.mockImplementation(async (_projectId, { ids }) => ({
      start: 0,
      audios: (ids ?? "").split(",").map((id) =>
        partial<PlayableTracks["audios"][number]>({
          id: Number(id),
          trackId: Number(id),
          owner: null,
        })
      ),
    }));
    const ids = Array.from({ length: 501 }, (_, i) => 501 - i);

    const queue = await tracksToPlayable(7, "primary", { query: {}, ids });

    expect(getPlayable).toHaveBeenCalledTimes(2);
    expect(queue?.items.map((item) => item.ownerId)).toEqual(ids);
  });

  it("starts named tracks at the one pressed, or nowhere without its audio", async () => {
    getPlayable.mockResolvedValue({
      start: 0,
      audios: [4, 9].map((id) =>
        partial<PlayableTracks["audios"][number]>({
          id,
          trackId: id,
          owner: null,
        })
      ),
    });
    const startAt = async (from: number) =>
      (await tracksToPlayable(7, "primary", { ids: [4, 5, 9], from }))?.start;

    expect(await startAt(9)).toBe(1);
    expect(await startAt(5)).toBe(-1);
  });
});

describe("trackToPlayable", () => {
  it("picks the policy version and falls back to newest attachment when no track audio exists", async () => {
    getAudios.mockResolvedValueOnce([version(1, 1, true), version(2, 2)]);
    const items = await trackToPlayable(
      7,
      { ...DEFAULT_PLAYBACK, versionToPlay: "latest" },
      "Kindling"
    );
    expect(items?.[0]).toMatchObject({
      ownerType: "track",
      ownerId: 7,
      title: "Kindling",
      trackAudio: { id: 2, version: 2, isPrimary: false },
    });

    getAudios.mockResolvedValueOnce([]);
    getAttachments.mockResolvedValueOnce([attachment]);
    const fallback = await trackToPlayable(7, DEFAULT_PLAYBACK);
    expect(fallback?.[0]?.asset).toBe(attachment);
  });

  it("skips attachments and toasts an error when noAudioFallback is none", async () => {
    getAudios.mockResolvedValue([]);

    const items = await trackToPlayable(
      7,
      { ...DEFAULT_PLAYBACK, noAudioFallback: "none" },
      "Kindling"
    );

    expect(items).toBeNull();
    expect(getAttachments).not.toHaveBeenCalled();
    expect(toastError).toHaveBeenCalledWith("Kindling has no audio");
  });
});
