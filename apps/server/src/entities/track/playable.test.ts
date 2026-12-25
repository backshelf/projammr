import { eq } from "drizzle-orm";
import { describe, expect, it } from "bun:test";
import { db } from "../../db/index.js";
import { trackAudios } from "../../db/schema/tracks.js";
import { setupSuite } from "../../test/fixtures.js";

const suite = setupSuite("Playable");
const {
  requireProject,
  request,
  expectAccess,
  mkTrack,
  mkPrimaryAudioWithLoudness,
} = suite;

type Playable = {
  trackId: number;
  trackAudio: { id: number; version: number; lufs: number | null };
  owner: { title: string } | null;
};

const read = async (query: string) => {
  const res = await request(
    "viewer",
    `/projects/${suite.projectId}/tracks/playable?${query}`
  );
  expect(res.status).toBe(200);
  const body = (await res.json()) as { audios: Playable[]; start: number };
  return {
    ...body,
    titles: body.audios.map((audio) => audio.owner?.title),
  };
};

describe("playable tracks", () => {
  it("queues a listing in the order it is shown, from the track pressed", async () => {
    requireProject();
    const [quiet, loud, silent, middle] = [
      await mkTrack("Order quiet"),
      await mkTrack("Order loud"),
      await mkTrack("Order silent"),
      await mkTrack("Order middle"),
    ];
    await mkPrimaryAudioWithLoudness(quiet, -20);
    await mkPrimaryAudioWithLoudness(loud, -6);
    await mkPrimaryAudioWithLoudness(middle, -12);
    const hidden = await mkTrack("Elsewhere");
    await mkPrimaryAudioWithLoudness(hidden, -10);

    const byTitle = await read("q=Order&sort=title.asc");
    expect(byTitle.titles).toEqual([
      "Order loud",
      "Order middle",
      "Order quiet",
    ]);
    expect(byTitle.start).toBe(0);
    expect(byTitle.audios[0]?.trackAudio).toMatchObject({
      version: 1,
      lufs: -6,
    });

    const reversed = await read(`q=Order&sort=title.desc&from=${middle}`);
    expect(reversed.titles).toEqual([
      "Order quiet",
      "Order middle",
      "Order loud",
    ]);
    expect(reversed.start).toBe(1);

    // A track with no audio is skipped, and what follows it is where to start.
    const fromSilent = await read(`q=Order&sort=title.asc&from=${silent}`);
    expect(fromSilent.start).toBe(3);
    const fromSilentDown = await read(`q=Order&sort=title.desc&from=${silent}`);
    expect(fromSilentDown.start).toBe(0);
  });

  it("queues the tracks named in the order named, and only the project's own", async () => {
    requireProject();
    const [first, second] = [
      await mkTrack("Named 1"),
      await mkTrack("Named 2"),
    ];
    await mkPrimaryAudioWithLoudness(first, -14);
    await mkPrimaryAudioWithLoudness(second, -14);

    const { audios, start } = await read(
      `ids=${second},999999999,${first},${second}&from=${first}`
    );
    expect(audios.map((audio) => audio.trackId)).toEqual([second, first]);
    expect(start).toBe(1);

    await expectAccess("GET", `/projects/${suite.projectId}/tracks/playable`, {
      viewer: 200,
      outsider: 404,
    });
  });

  it("answers the versions a kept queue names that are still there", async () => {
    requireProject();
    const trackId = await mkTrack("Kept");
    await mkPrimaryAudioWithLoudness(trackId, -14);
    const [audio] = await db
      .select({ id: trackAudios.id })
      .from(trackAudios)
      .where(eq(trackAudios.trackId, trackId));

    const res = await request(
      "viewer",
      `/projects/${suite.projectId}/audios/playable?ids=${audio!.id},999999999`
    );
    expect(res.status).toBe(200);
    const rows = (await res.json()) as Playable[];
    expect(rows.map((row) => row.trackAudio.id)).toEqual([audio!.id]);
    expect(rows[0]?.owner?.title).toBe("Kept");

    expect(
      (
        await request(
          "outsider",
          `/projects/${suite.projectId}/audios/playable?ids=${audio!.id}`
        )
      ).status
    ).toBe(404);
  });
});
