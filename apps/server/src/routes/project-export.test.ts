import { describe, expect, it } from "bun:test";
import { eq } from "drizzle-orm";
import { db } from "../db/index.js";
import { tracks } from "../db/schema/tracks.js";
import { setupSuite } from "../test/fixtures.js";
import { readZip } from "../test/zip-reader.js";

const suite = setupSuite("Project export");
const { requireProject, request, expectAccess, mkTrack, mkCollection } = suite;

const paragraph = (text: string) => [
  {
    id: crypto.randomUUID(),
    type: "paragraph",
    props: {},
    content: [{ type: "text", text, styles: {} }],
    children: [],
  },
];

async function send(method: string, path: string, body: unknown) {
  const res = await request("owner", path, {
    method,
    body: JSON.stringify(body),
  });
  expect(res.status, `${method} ${path}`).toBeLessThan(300);
  return res;
}

describe("GET /projects/:id/export", () => {
  it("holds the catalogue, archived tracks, notes, lyrics and running orders included", async () => {
    requireProject();
    const first = await mkTrack("Slow, Low?");
    const second = await mkTrack("Outro");
    await send("PATCH", `/tracks/${first}`, {
      artists: ["Ada", "Bo"],
      notes: paragraph("Needs a new bridge"),
      tempo: "92.5",
      rootNote: "F#",
      scale: "Minor",
    });
    await send("POST", "/notes", {
      trackId: first,
      body: paragraph("Low tide, slow tide"),
    });
    const collectionId = await mkCollection("EP");
    await send("POST", `/collections/${collectionId}/tracks/bulk`, {
      trackIds: [second, first],
    });
    await db
      .update(tracks)
      .set({ archivedAt: new Date() })
      .where(eq(tracks.id, second));

    const res = await request("viewer", `/projects/${suite.projectId}/export`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toContain("attachment");

    const files = new Map(
      readZip(new Uint8Array(await res.arrayBuffer())).map((entry) => [
        entry.name,
        entry.data.toString("utf8"),
      ])
    );
    const json = JSON.parse(files.get("project.json")!) as {
      project: { id: number };
      statuses: unknown[];
      collections: { id: number; trackIds: number[] }[];
      tracks: { id: number; archivedAt: string | null }[];
    };
    expect(json.project.id).toBe(suite.projectId!);
    expect(json.statuses.length).toBeGreaterThan(0);
    expect(json.collections.map((c) => [c.id, c.trackIds])).toEqual([
      [collectionId, [second, first]],
    ]);
    const archived = json.tracks.find((t) => t.id === second);
    expect(typeof archived?.archivedAt).toBe("string");

    // The key and tempo are the track's own: it has no set to take them from.
    expect(json.tracks.find((t) => t.id === first)).toMatchObject({
      tempo: "92.5",
      rootNote: "F#",
      scale: "Minor",
      key: "F# Minor",
      bpm: "92.5",
    });
    const row = files
      .get("tracks.csv")!
      .split("\r\n")
      .find((line) => line.startsWith(`${first},`));
    expect(row).toStartWith(`${first},"Slow, Low?","Ada, Bo"`);
    expect(row).toContain(",F# Minor,92.5,");
    expect(files.get("running-orders.csv")).toContain(
      `${collectionId},EP,1,${second},Outro\r\n` +
        `${collectionId},EP,2,${first},"Slow, Low?"\r\n`
    );
    expect(files.has("collections.csv")).toBe(true);
    expect(files.has("sets.csv")).toBe(true);
    // A name every system can unpack: Windows refuses a "?".
    expect(files.get("Notes/Slow, Low_.md")).toBe("Needs a new bridge\n");
    expect(files.get("Lyrics/Slow, Low_.md")).toBe("Low tide, slow tide\n");
  });

  it("is any member's to take, and nobody else's", async () => {
    requireProject();
    await expectAccess("GET", `/projects/${suite.projectId}/export`, {
      viewer: 200,
      editor: 200,
      owner: 200,
    });
  });
});
