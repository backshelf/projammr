import { and, eq, inArray, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { buildOpenApiDocument } from "../../scripts/generate-api.js";
import { app } from "../app.js";
import { db, withTrash } from "../db/index.js";
import { sweepTrash } from "../db/queries/trash.js";
import { collectionTracks } from "../db/schema/collections.js";
import { notes } from "../db/schema/notes.js";
import { sessions } from "../db/schema/sessions.js";
import { trackAudioDiffs } from "../db/schema/track-audio-analysis.js";
import { trackAudios, tracks } from "../db/schema/tracks.js";
import { trash, TRASH_DAYS } from "../db/schema/trash.js";
import { DAY_MS } from "../lib/duration.js";
import { savePayload, adoptNewSet, pushSaves } from "../test/dit-history.js";
import { servedAt, setParentImage, setupSuite } from "../test/fixtures.js";
import {
  restoreInstancePolicy,
  stubInstancePolicy,
} from "../test/instance-policy.js";
import { readZip } from "../test/zip-reader.js";

const suite = setupSuite("Trash");
const { owner, editor, request, requireProject, mkTrack, mkCollection } = suite;
const { mkSession, uploadAsset, uploadImage, throwawayProject, requestAs } =
  suite;

type Kind = "track" | "collection";
type Item = { kind: Kind; id: number };

const post = (path: string, body: unknown, caller = "owner" as const) =>
  request(caller, path, { method: "POST", body: JSON.stringify(body) });

const json = async <T = Record<string, never>>(
  res: Response | Promise<Response>
) => {
  const answer = await res;
  expect(answer.ok, `${answer.url} answered ${answer.status}`).toBe(true);
  return (await answer.json()) as T;
};

const remove = async ({ kind, id }: Item) =>
  expect(
    (await request("editor", `/${kind}s/${id}`, { method: "DELETE" })).status
  ).toBe(204);

type Lost = { collections: number; sessions: number; lyrics: number };
const NOTHING_LOST: Lost = { collections: 0, sessions: 0, lyrics: 0 };

const restore = (...items: Item[]) =>
  json<{ restored: Item[]; lost: Lost }>(
    post(`/projects/${suite.projectId}/trash/restore`, { items })
  );

const listTrash = () =>
  json<
    {
      kind: Kind;
      id: number;
      title: string;
      archived: boolean;
      trashedAt: string;
      expiresAt: string;
      trashedBy: { id: string } | null;
    }[]
  >(request("editor", `/projects/${suite.projectId}/trash`));

const mkNote = (text: string, trackId?: number, caller = owner) =>
  json<{ id: number; version: number }>(
    requestAs(caller, "/notes", {
      method: "POST",
      body: JSON.stringify({ body: [paragraph(text)], trackId }),
    })
  );

const paragraph = (text: string) => ({
  type: "paragraph",
  content: [{ type: "text", text }],
});

const addToCollection = async (collectionId: number, ...ids: number[]) => {
  for (const trackId of ids) {
    const res = await post(`/collections/${collectionId}/tracks`, { trackId });
    expect(res.ok).toBe(true);
  }
};

const runningOrder = async (collectionId: number) => {
  const rows = await db
    .select({
      id: collectionTracks.trackId,
      number: collectionTracks.trackNumber,
    })
    .from(collectionTracks)
    .where(eq(collectionTracks.collectionId, collectionId))
    .orderBy(collectionTracks.trackNumber);
  return rows.map((row) => [row.number, row.id]);
};

const sessionLink = async (id: number) => {
  const [row] = await db
    .select({ trackId: sessions.trackId, main: sessions.main })
    .from(sessions)
    .where(eq(sessions.id, id));
  return row;
};

beforeEach(() => {
  stubInstancePolicy({
    rateLimits: {
      "guest-signin": { burst: 50, perMinute: 50 },
      // Every link is read three times over, a whole collection's files each.
      "share-stream": { burst: 200, perMinute: 200 },
    },
  });
});
afterEach(() => restoreInstancePolicy());

describe("what is in the trash is nowhere else", () => {
  /**
   * In every title, file name and text of the trashed things and of nothing
   * else, so an answer that holds it mentions one of them.
   */
  const MARK = "Zqx";

  async function seed() {
    const collectionId = await mkCollection(`${MARK} Record`);
    const liveCollection = await mkCollection("Kept Record");
    const trackId = await mkTrack(`${MARK} Song`);
    const liveTrack = await mkTrack("Kept Song");
    await addToCollection(collectionId, liveTrack, trackId);
    await addToCollection(liveCollection, liveTrack, trackId);

    const files = [];
    const served: string[] = [];
    for (const name of ["one.wav", "two.wav", "sheet.jpeg", "cover.jpeg"]) {
      const asset = await uploadAsset(`${MARK}-${name}`);
      files.push(asset.id);
      served.push(servedAt(asset.assetPath));
    }
    const [one, two, sheet, sleeve] = files as [number, number, number, number];
    const versions = await db
      .insert(trackAudios)
      .values([
        { trackId, assetId: one, version: 1 },
        {
          trackId,
          assetId: two,
          version: 2,
          isPrimary: true,
          audioPeaks: [0, 1],
        },
      ])
      .returning({ id: trackAudios.id });
    const [first, second] = versions.map((row) => row.id) as [number, number];

    await db.insert(trackAudioDiffs).values({
      fromId: first,
      toId: second,
      aligned: true,
      change: [],
      loudnessDelta: [],
      summary: { changedSeconds: 0, changedShare: 0, loudestChange: null },
      analysisVersion: 1,
    });
    const picture = await uploadImage("artwork.jpeg");
    const covered = await setParentImage(
      (path, init) => request("owner", path, init),
      {
        imageId: picture.id,
        kind: "track",
        parentId: trackId,
        projectId: suite.projectId,
      }
    );
    expect(covered.ok).toBe(true);

    for (const [kind, id, assetId] of [
      ["track", trackId, sheet],
      ["collection", collectionId, sleeve],
    ] as const) {
      expect((await post(`/${kind}s/${id}/attachments`, { assetId })).ok).toBe(
        true
      );
      expect(
        (await request("owner", `/me/pins/${kind}/${id}`, { method: "PUT" })).ok
      ).toBe(true);
      const labelled = await request("owner", `/${kind}s/${id}/labels`, {
        method: "PUT",
        body: JSON.stringify({ names: [`Kept label`] }),
      });
      expect(labelled.ok).toBe(true);
      const comment = await post("/comments", {
        targetType: kind,
        targetId: id,
        content: `${MARK} remark`,
      });
      expect(comment.status).toBe(201);
    }
    // Somebody else's, so it is unread to the owner, who asks.
    const onVersion = await request("editor", "/comments", {
      method: "POST",
      body: JSON.stringify({
        targetType: "track_audio",
        targetId: second,
        content: `${MARK} timed`,
        positionMs: 10,
      }),
    });
    expect(onVersion.status).toBe(201);

    const types = await json<{ id: number }[]>(
      request("owner", `/projects/${suite.projectId}/relation-types`)
    );
    const related = await post(`/tracks/${liveTrack}/relations`, {
      toTrackId: trackId,
      relationTypeId: types[0]!.id,
    });
    expect(related.status).toBe(201);

    const lyrics = await mkNote(`${MARK} verse`, trackId);
    const note = await mkNote(`${MARK} thought`);

    const set = await adoptNewSet(suite, "Kept Set");
    await pushSaves(suite, set, "main", [
      savePayload("trash-a", Date.now() - 1000),
      savePayload("trash-b", Date.now()),
    ]);
    const linked = await request("owner", `/sessions/${set.sessionId}`, {
      method: "PATCH",
      body: JSON.stringify({ trackId, main: true }),
    });
    expect(linked.ok).toBe(true);

    const tokens: string[] = [];
    for (const [type, entityType, entityId] of [
      ["connected", "track", trackId],
      ["snapshot", "track", trackId],
      ["connected", "collection", collectionId],
    ] as const) {
      const link = await json<{ token: string }>(
        post(`/share/${type}`, { entityType, entityId, downloadsEnabled: true })
      );
      tokens.push(link.token);
    }

    return {
      collectionId,
      liveCollection,
      trackId,
      liveTrack,
      files: { one, two, sheet, sleeve },
      served,
      first,
      second,
      lyrics: lyrics.id,
      note: note.id,
      set,
      tokens,
      now: Date.now(),
    };
  }

  type Seeded = Awaited<ReturnType<typeof seed>>;

  /** Every address each GET route is asked at, by its path in the API document. */
  function addresses(route: string, s: Seeded): string[] | null {
    const project = String(suite.projectId);
    const span = `from=${s.now - 30 * DAY_MS}&to=${s.now + DAY_MS}`;
    const q = `q=${MARK}`;

    const listed: Record<string, string[]> = {
      "/api/projects/{id}/search": [`/projects/${project}/search?${q}`],
      "/api/projects/{id}/heatmap": [`/projects/${project}/heatmap?${span}`],
      "/api/projects/{id}/audios/playable": [
        `/projects/${project}/audios/playable?ids=${s.trackId},${s.liveTrack}`,
      ],
      "/api/projects/{id}/new-versions": [
        `/projects/${project}/new-versions?since=0`,
      ],
      "/api/projects/{id}/feedback": ["open", "unread"].map(
        (show) => `/projects/${project}/feedback?show=${show}`
      ),
      "/api/projects/{id}/plugins/sessions": [
        `/projects/${project}/plugins/sessions?device=x`,
      ],
      "/api/projects/{id}/samples/sessions": [
        `/projects/${project}/samples/sessions?path=x`,
      ],
      "/api/me/heatmap": [`/me/heatmap?${span}`],
      "/api/me/search": [`/me/search?${q}`],
      "/api/notes/search": [`/notes/search?${q}`],
      "/api/settings/user/{id}/export": [
        `/settings/user/${owner.userId}/export`,
      ],
      "/api/comments/{targetType}/{targetId}": [
        `/comments/track/${s.trackId}`,
        `/comments/collection/${s.collectionId}`,
        `/comments/track_audio/${s.second}`,
      ],
      "/api/track-audios/{id}/measures/{measure}": [
        `/track-audios/${s.second}/measures/peaks`,
      ],
      "/api/track-audios/{id}/diff/{otherId}": [
        `/track-audios/${s.first}/diff/${s.second}`,
      ],
      "/api/share": [
        `/share?entityType=track&entityId=${s.trackId}`,
        `/share?entityType=collection&entityId=${s.collectionId}`,
      ],
      "/api/share/options": [
        `/share/options?entityType=track&entityId=${s.trackId}`,
        `/share/options?entityType=collection&entityId=${s.collectionId}`,
      ],
      "/api/share/{token}": s.tokens.map((token) => `/share/${token}`),
      "/api/share/{token}/stream": s.tokens.map(
        (token) => `/share/${token}/stream?id=${s.second}`
      ),
      "/api/share/{token}/cover/{id}": s.tokens.map(
        (token) => `/share/${token}/cover/${s.second}`
      ),
      "/api/share/{token}/download": s.tokens.map(
        (token) => `/share/${token}/download`
      ),
      "/api/share/{token}/comments": s.tokens.map(
        (token) => `/share/${token}/comments?id=${s.second}`
      ),
      "/api/assets/{id}": Object.values(s.files).map((id) => `/assets/${id}`),
      "/api/assets/{id}/attachments": Object.values(s.files).map(
        (id) => `/assets/${id}/attachments`
      ),
      "/api/notes/{id}": [`/notes/${s.lyrics}`, `/notes/${s.note}`],
      "/api/notes/{id}/text": [
        `/notes/${s.lyrics}/text`,
        `/notes/${s.note}/text`,
      ],
      "/api/notes/{id}/versions": [
        `/notes/${s.lyrics}/versions`,
        `/notes/${s.note}/versions`,
      ],
      "/api/dit/v1/repos/{id}": [`/dit/v1/repos/${s.set.repoId}`],
      "/api/dit/v1/repos/{id}/sets/{setId}/branches": [
        `/dit/v1/repos/${s.set.repoId}/sets/${s.set.ditSetId}/branches`,
      ],
      "/api/dit/v1/repos/{id}/sets/{setId}/commits": [
        `/dit/v1/repos/${s.set.repoId}/sets/${s.set.ditSetId}/commits`,
      ],
    };
    if (listed[route]) return listed[route];

    const at = (path: string) => path.replace(/^\/api/, "");
    if (/^\/api\/(projects|collections|tracks|sessions)\/\{id\}/.test(route)) {
      const ids = {
        projects: [project],
        collections: [s.collectionId, s.liveCollection],
        tracks: [s.trackId, s.liveTrack],
        sessions: [s.set.sessionId],
      }[route.split("/")[2] as "projects"];
      return ids.map((id) => at(route).replace("{id}", String(id)));
    }
    if (route.includes("{projectId}")) {
      return [at(route).replace("{projectId}", project)];
    }
    return route.includes("{") ? null : [at(route)];
  }

  /** The GET routes nothing is asked of, each for what it cannot say. */
  const NOT_ASKED: Record<string, string> = {
    "/api/projects/{id}/trash": "the trash's own",
    "/api/notes/trash": "the trash's own",
    "/api/notes/{id}/versions/{versionId}":
      "one earlier text, behind the same note gate as the list",
    "/api/projects/{id}/jobs/events": "a stream of job ids and their progress",
    "/api/invites/{token}": "names a project and an inviter",
    "/api/statuses/{id}": "one row of the project's vocabulary",
    "/api/images/{id}": "one image, which names nothing it is on",
    "/api/jobs/{id}": "one job, by an id only its starter was given",
    "/api/admin/storage": "an admin's: projects and their totals",
    "/api/admin/users": "an admin's: accounts",
    "/api/admin/machines": "an admin's: computers",
    "/api/settings/audit": "an admin's: settings and who changed them",
    "/api/sessions/{id}/diff": "the files of a set, by save",
    "/api/sessions/{id}/deep-diff": "the devices and clips of a set, by save",
    "/api/repos/{id}/archive": "a repository's bytes",
    "/api/commits/{id}/set": "a set's bytes, by commit",
    "/api/commits/{id}/archive": "a set's bytes, by commit",
    "/api/saves/{id}/set": "a set's bytes, by save",
    "/api/samples/{hash}": "one sample's bytes, by content",
    "/api/dit/v1/commits/{id}": "one commit of a set",
    "/api/lyrics/rhymes": "a dictionary",
    "/api/lyrics/synonyms": "a dictionary",
  };

  /**
   * What was written down when it happened keeps the names it used, as it does
   * once a thing is deleted for good: the before and after of a change to
   * something else, and why a job failed. A search's score falls with the
   * clock and deleting is activity of its own, so those are left out as well.
   */
  const LEFT_OUT = [
    "changes",
    "error",
    "score",
    "lastActivityAt",
    "exportedAt",
  ];

  const comparable = (body: string) =>
    JSON.stringify(
      JSON.parse(body, (key, value: unknown) =>
        LEFT_OUT.includes(key) ? undefined : value
      )
    );

  /** A collection's own answer lists its tracks in no order; its running order is another route's. */
  const inIdOrder = (body: string) =>
    body.startsWith("{")
      ? JSON.stringify(
          JSON.parse(body, (key, value: unknown) =>
            key === "tracks" && Array.isArray(value)
              ? value.toSorted((a, b) => a.id - b.id)
              : value
          )
        )
      : body;

  async function bodyOf(res: Response): Promise<string> {
    const bytes = new Uint8Array(await res.arrayBuffer());
    const text = Buffer.from(bytes).toString("utf8");
    const type = res.headers.get("content-type") ?? "";
    if (type.includes("json")) return comparable(text);
    if (!type.includes("zip")) return text;
    return readZip(bytes)
      .map(
        (entry) =>
          `${entry.name}\n${entry.data.toString("utf8").replace(/"exportedAt".*/, "")}`
      )
      .join("\n");
  }

  async function readEverything(s: Seeded) {
    const document = await buildOpenApiDocument();
    const paths = document.paths as Record<string, { get?: unknown }>;
    const read = new Map<string, { status: number; body: string }>();
    const unknown: string[] = [];
    for (const [route, methods] of Object.entries(paths)) {
      if (!methods.get || route in NOT_ASKED) continue;
      const asked = addresses(route, s);
      if (!asked) {
        unknown.push(route);
        continue;
      }
      for (const address of asked) {
        const res = await request("owner", address);
        read.set(address, { status: res.status, body: await bodyOf(res) });
      }
    }
    // A route added later has to be given an address or a reason here.
    expect(unknown).toEqual([]);
    return read;
  }

  const fetchFile = (path: string) =>
    app.request(path, { headers: { Cookie: owner.cookie } });

  const mentions = (read: Awaited<ReturnType<typeof readEverything>>) =>
    [...read].filter(([, { body }]) => body.includes(MARK)).map(([at]) => at);

  it("disappears from every read route, and comes back to all of them on a restore", async () => {
    requireProject();
    const s = await seed();
    const before = await readEverything(s);
    for (const path of s.served) {
      expect((await fetchFile(path)).status, path).toBe(200);
    }
    const refused = [...before].filter(([, { status }]) => status >= 400);
    expect(refused.map(([address, { status }]) => [status, address])).toEqual(
      []
    );
    const servedBefore = mentions(before);
    // The walk is worth something only while these say the name at all.
    for (const address of [
      `/projects/${suite.projectId}/search?q=${MARK}`,
      `/me/search?q=${MARK}`,
      `/projects/${suite.projectId}/tracks/summary`,
      `/projects/${suite.projectId}/collections/paginated`,
      `/projects/${suite.projectId}/feed`,
      `/projects/${suite.projectId}/feedback?show=open`,
      `/projects/${suite.projectId}/feedback?show=unread`,
      `/projects/${suite.projectId}/new-versions?since=0`,
      `/projects/${suite.projectId}/audios/playable?ids=${s.trackId},${s.liveTrack}`,
      `/tracks/${s.liveTrack}`,
      `/collections/${s.liveCollection}/tracks`,
      `/sessions/${s.set.sessionId}`,
      `/assets/project/${suite.projectId}`,
      `/share/${s.tokens[0]}`,
      `/notes`,
    ]) {
      expect(servedBefore, `nothing to hide at ${address}`).toContain(address);
    }

    await remove({ kind: "track", id: s.trackId });
    await remove({ kind: "collection", id: s.collectionId });
    for (const id of [s.lyrics, s.note]) {
      const gone = await request("owner", `/notes/${id}`, { method: "DELETE" });
      expect(gone.status).toBe(204);
    }

    const during = await readEverything(s);
    expect(mentions(during)).toEqual([]);
    for (const path of s.served) {
      expect((await fetchFile(path)).status, path).toBe(404);
    }
    for (const [address, { status }] of during) {
      const id = address.match(/^\/(tracks|collections|notes)\/(\d+)/);
      const trashedIds: Record<string, number[]> = {
        tracks: [s.trackId],
        collections: [s.collectionId],
        notes: [s.lyrics, s.note],
      };
      if (id && trashedIds[id[1]!]!.includes(Number(id[2]))) {
        expect(status, address).toBe(404);
      }
      if (address.startsWith("/share/") && !address.startsWith("/share/opt")) {
        expect(status, address).toBe(404);
      }
    }

    expect(
      await restore(
        { kind: "track", id: s.trackId },
        { kind: "collection", id: s.collectionId }
      )
    ).toEqual({
      restored: [
        { kind: "collection", id: s.collectionId },
        { kind: "track", id: s.trackId },
      ],
      // The lyrics were deleted in their own right, and come back on their own.
      lost: { ...NOTHING_LOST, lyrics: 1 },
    });
    const lyrics = await json<{ linkLost: boolean }>(
      post(`/notes/${s.lyrics}/restore`, {})
    );
    expect(lyrics.linkLost).toBe(false);
    await json(post(`/notes/${s.note}/restore`, {}));

    const after = await readEverything(s);
    // What the feed and the job queue add between two reads aside, every
    // answer is the one it was.
    const settles =
      /\/(health|activity|feed(?!back)|today|heatmap|storage|jobs|audit)/;
    const steady = (at: string) => !settles.test(at);
    expect(mentions(after).filter(steady)).toEqual(servedBefore.filter(steady));
    for (const [address, { status, body }] of before) {
      expect(after.get(address)!.status, address).toBe(status);
      if (steady(address)) {
        expect(inIdOrder(after.get(address)!.body), address).toBe(
          inIdOrder(body)
        );
      }
    }
  }, 60_000);

  it("refuses every write to it until it is restored", async () => {
    requireProject();
    const trackId = await mkTrack("Untouchable");
    const other = await mkTrack("Touchable");
    const collectionId = await mkCollection("Untouchable Record");
    await remove({ kind: "track", id: trackId });
    await remove({ kind: "collection", id: collectionId });

    const attempts: [string, string, unknown][] = [
      ["PATCH", `/tracks/${trackId}`, { title: "Changed" }],
      ["DELETE", `/tracks/${trackId}`, undefined],
      ["PATCH", `/collections/${collectionId}`, { title: "Changed" }],
      ["POST", `/collections/${collectionId}/tracks`, { trackId: other }],
      [
        "POST",
        "/comments",
        { targetType: "track", targetId: trackId, content: "Hello?" },
      ],
      [
        "POST",
        "/sessions",
        {
          name: "S",
          daw: "ableton",
          projectId: suite.projectId,
          trackId,
        },
      ],
    ];
    for (const [method, path, body] of attempts) {
      const res = await request("owner", path, {
        method,
        body: JSON.stringify(body),
      });
      expect(res.status, `${method} ${path}`).toBe(404);
    }

    const bulk = await json<{ updated: number }>(
      request("owner", "/tracks/bulk", {
        method: "PATCH",
        body: JSON.stringify({
          projectId: suite.projectId,
          selection: { ids: [trackId] },
          patch: { title: "Changed" },
        }),
      })
    );
    expect(bulk.updated).toBe(0);
    await restore({ kind: "track", id: trackId });
    const [row] = await db
      .select({ title: tracks.title })
      .from(tracks)
      .where(eq(tracks.id, trackId));
    expect(row!.title).toBe("Untouchable");
  });
});

describe("a project's trash", () => {
  it("lists what was deleted, by whom, until when, and whether it was archived", async () => {
    requireProject();
    const trackId = await mkTrack("Listed");
    await request("owner", "/tracks/bulk/archive", {
      method: "POST",
      body: JSON.stringify({
        projectId: suite.projectId,
        selection: { ids: [trackId] },
      }),
    });
    await remove({ kind: "track", id: trackId });

    const [entry] = await listTrash();
    expect(entry).toMatchObject({
      kind: "track",
      id: trackId,
      title: "Listed",
      archived: true,
      trashedBy: { id: editor.userId },
    });
    expect(Date.parse(entry!.expiresAt) - Date.parse(entry!.trashedAt)).toBe(
      TRASH_DAYS * DAY_MS
    );

    await restore({ kind: "track", id: trackId });
    const track = await json<{ archivedAt: string | null }>(
      request("owner", `/tracks/${trackId}`)
    );
    expect(track.archivedAt).not.toBeNull();
    expect((await listTrash()).map((item) => item.id)).not.toContain(trackId);
  });

  it("is for whoever may delete, and only in their own project", async () => {
    requireProject();
    const trackId = await mkTrack("Guarded");
    await remove({ kind: "track", id: trackId });
    const items = [{ kind: "track", id: trackId }];
    const path = `/projects/${suite.projectId}/trash`;
    await suite.expectAccess("GET", path, { viewer: 403, editor: 200 });
    await suite.expectAccess("DELETE", path, { viewer: 403 }, { items });
    await suite.expectAccess(
      "POST",
      `${path}/restore`,
      { viewer: 403 },
      { items }
    );

    const other = await throwawayProject("Trash Elsewhere");
    const reached = await json<{ restored: Item[] }>(
      requestAs(other.owner, `/projects/${other.id}/trash/restore`, {
        method: "POST",
        body: JSON.stringify({ items }),
      })
    );
    expect(reached.restored).toEqual([]);
    const purged = await json<{ purged: Item[] }>(
      requestAs(other.owner, `/projects/${other.id}/trash`, {
        method: "DELETE",
        body: JSON.stringify({ items }),
      })
    );
    expect(purged.purged).toEqual([]);
    expect((await listTrash()).map((item) => item.id)).toContain(trackId);
  });

  it("deletes for good only what is in it, and leaves the files", async () => {
    requireProject();
    const live = await mkTrack("Alive");
    const doomed = await mkTrack("Doomed");
    const file = await uploadAsset("doomed.wav");
    await db
      .insert(trackAudios)
      .values({ trackId: doomed, assetId: file.id, version: 1 });
    await remove({ kind: "track", id: doomed });
    expect((await request("owner", `/assets/${file.id}`)).status).toBe(404);

    const res = await suite.purge("track", [live, doomed]);
    expect(await res.json()).toEqual({
      purged: [{ kind: "track", id: doomed }],
    });
    expect((await request("owner", `/tracks/${live}`)).status).toBe(200);
    expect((await request("owner", `/assets/${file.id}`)).status).toBe(200);
    expect((await restore({ kind: "track", id: doomed })).restored).toEqual([]);
  });

  it("takes back a bulk delete with the ids it answered", async () => {
    requireProject();
    const collectionId = await mkCollection("Bulk Order");
    const ids = [
      await mkTrack("Bulk One"),
      await mkTrack("Bulk Two"),
      await mkTrack("Bulk Three"),
    ];
    await addToCollection(collectionId, ...ids);
    const order = await runningOrder(collectionId);

    const gone = await json<{ ids: number[] }>(
      request("owner", "/tracks/bulk", {
        method: "DELETE",
        body: JSON.stringify({
          projectId: suite.projectId,
          selection: { ids: [ids[0], ids[2]] },
        }),
      })
    );
    expect(await runningOrder(collectionId)).toEqual([order[1]!]);
    await restore(...gone.ids.map((id) => ({ kind: "track" as const, id })));
    expect(await runningOrder(collectionId)).toEqual(order);
  });

  it("logs a restore as one", async () => {
    requireProject();
    const trackId = await mkTrack("Logged");
    await remove({ kind: "track", id: trackId });
    await restore({ kind: "track", id: trackId });
    const feed = await json<{ action: string }[]>(
      request(
        "owner",
        `/projects/${suite.projectId}/activity?entityType=track&entityId=${trackId}`
      )
    );
    expect(feed.map((row) => row.action)).toEqual([
      "restored",
      "deleted",
      "created",
    ]);
    const { entries } = await json<{ entries: { action: string }[] }>(
      request(
        "owner",
        `/projects/${suite.projectId}/feed?entityType=track&entityId=${trackId}&kind=deleted`
      )
    );
    expect(entries.map((entry) => entry.action)).toEqual([
      "restored",
      "deleted",
    ]);
  });
});

describe("what the trash still holds on to", () => {
  it("moves a trashed track off a status that is deleted", async () => {
    requireProject();
    const trackId = await mkTrack("Status Gone");
    const status = await suite.mkStatus("Going");
    const target = await suite.mkStatus("Staying");
    const set = await request("owner", `/tracks/${trackId}`, {
      method: "PATCH",
      body: JSON.stringify({ statusId: status.id }),
    });
    expect(set.ok).toBe(true);
    await remove({ kind: "track", id: trackId });
    const deleted = await request(
      "owner",
      `/statuses/${status.id}?moveToId=${target.id}`,
      { method: "DELETE" }
    );
    expect(deleted.ok, await deleted.text()).toBe(true);
    await restore({ kind: "track", id: trackId });
    expect((await request("owner", `/tracks/${trackId}`)).status).toBe(200);
  });

  it("keeps a relation type a trashed track uses, and says so", async () => {
    requireProject();
    const [from, to] = [await mkTrack("Cover"), await mkTrack("Original")];
    const type = await json<{ id: number }>(
      post(`/projects/${suite.projectId}/relation-types`, {
        name: "trashed type",
      })
    );
    const related = await post(`/tracks/${from}/relations`, {
      toTrackId: to,
      relationTypeId: type.id,
    });
    expect(related.status).toBe(201);
    await remove({ kind: "track", id: from });
    const path = `/projects/${suite.projectId}/relation-types/${type.id}`;
    const refused = await request("owner", path, { method: "DELETE" });
    expect(refused.status).toBe(409);
    expect(await refused.text()).toContain("in the trash");
    await suite.purge("track", [from]);
    expect((await request("owner", path, { method: "DELETE" })).status).toBe(
      204
    );
  });

  it("goes with its project", async () => {
    requireProject();
    const other = await throwawayProject("Trash And All");
    const { id } = await json<{ id: number }>(
      requestAs(other.owner, "/tracks", {
        method: "POST",
        body: JSON.stringify({ title: "T", artists: [], projectId: other.id }),
      })
    );
    const trashed = await requestAs(other.owner, `/tracks/${id}`, {
      method: "DELETE",
    });
    expect(trashed.status).toBe(204);
    const deleted = await requestAs(other.owner, `/projects/${other.id}`, {
      method: "DELETE",
    });
    expect(deleted.status).toBe(204);
    const left = await withTrash((tx) =>
      tx.select({ id: tracks.id }).from(tracks).where(eq(tracks.id, id))
    );
    expect(left).toEqual([]);
  });
});

describe("a restore into a project that has moved on", () => {
  it("gives a track its number back, moving up what took it", async () => {
    requireProject();
    const collectionId = await mkCollection("Crowded");
    const [a, b, c] = [
      await mkTrack("Crowded A"),
      await mkTrack("Crowded B"),
      await mkTrack("Crowded C"),
    ];
    await addToCollection(collectionId, a, b);
    await remove({ kind: "track", id: a });
    await addToCollection(collectionId, c);
    const renumbered = await request(
      "owner",
      `/collections/${collectionId}/tracks/${c}/number`,
      { method: "PATCH", body: JSON.stringify({ trackNumber: 1 }) }
    );
    expect(renumbered.ok).toBe(true);

    expect((await restore({ kind: "track", id: a })).lost).toEqual(
      NOTHING_LOST
    );
    const order = await runningOrder(collectionId);
    expect(order[0]).toEqual([1, a]);
    expect(new Set(order.map(([number]) => number)).size).toBe(3);
  });

  it("finds its place in a collection that is itself in the trash", async () => {
    requireProject();
    const collectionId = await mkCollection("Both Gone");
    const trackId = await mkTrack("Both Gone Track");
    await addToCollection(collectionId, trackId);
    await remove({ kind: "collection", id: collectionId });
    await remove({ kind: "track", id: trackId });
    await restore({ kind: "track", id: trackId });
    await restore({ kind: "collection", id: collectionId });
    expect(await runningOrder(collectionId)).toEqual([[1, trackId]]);
  });

  it("says what is gone: a collection deleted for good, a session given away", async () => {
    requireProject();
    const collectionId = await mkCollection("Gone For Good");
    const trackId = await mkTrack("Homeless");
    const other = await mkTrack("Taker");
    await addToCollection(collectionId, trackId);
    const kept = await mkSession({ name: "Kept", trackId, main: true });
    const taken = await mkSession({ name: "Taken", trackId });
    await remove({ kind: "track", id: trackId });
    expect(await sessionLink(kept.id)).toEqual({ trackId: null, main: true });

    await remove({ kind: "collection", id: collectionId });
    await suite.purge("collection", [collectionId]);
    await request("owner", `/sessions/${taken.id}`, {
      method: "PATCH",
      body: JSON.stringify({ trackId: other }),
    });

    const { lost } = await restore({ kind: "track", id: trackId });
    expect(lost).toEqual({ collections: 1, sessions: 1, lyrics: 0 });
    expect(await sessionLink(kept.id)).toEqual({ trackId, main: true });
    expect((await sessionLink(taken.id))!.trackId).toBe(other);
  });

  it("keeps words written since to their author when someone else restores", async () => {
    requireProject();
    const trackId = await mkTrack("Private Verse");
    const note = await mkNote("First draft", trackId, editor);
    await remove({ kind: "track", id: trackId });
    const read = await json<{ version: number; track: unknown }>(
      request("editor", `/notes/${note.id}`)
    );
    expect(read.track).toBeNull();
    const saved = await request("editor", `/notes/${note.id}`, {
      method: "PATCH",
      body: JSON.stringify({
        version: read.version,
        body: [paragraph("Not for them")],
      }),
    });
    expect(saved.ok).toBe(true);

    const { lost } = await restore({ kind: "track", id: trackId });
    expect(lost.lyrics).toBe(1);
    expect((await request("owner", `/notes/${note.id}`)).status).toBe(404);
  });

  it("links lyrics nobody touched again", async () => {
    requireProject();
    const trackId = await mkTrack("Same Verse");
    const note = await mkNote("Untouched", trackId, editor);
    await remove({ kind: "track", id: trackId });
    expect((await restore({ kind: "track", id: trackId })).lost).toEqual(
      NOTHING_LOST
    );
    expect((await request("owner", `/notes/${note.id}`)).status).toBe(200);
  });
});

describe("a note's trash", () => {
  const trashed = (caller: "owner" | "editor") =>
    json<{ id: number; title: string; wasLyrics: boolean }[]>(
      request(caller, "/notes/trash")
    );

  it("is its author's alone", async () => {
    requireProject();
    const { id } = await mkNote("Mine alone", undefined, editor);
    await request("editor", `/notes/${id}`, { method: "DELETE" });
    expect(await trashed("editor")).toMatchObject([
      { id, title: "Mine alone", wasLyrics: false },
    ]);
    expect((await trashed("owner")).map((note) => note.id)).not.toContain(id);
    expect((await post(`/notes/${id}/restore`, {})).status).toBe(404);
    expect(
      (await request("owner", `/notes/trash/${id}`, { method: "DELETE" }))
        .status
    ).toBe(404);

    const purged = await request("editor", `/notes/trash/${id}`, {
      method: "DELETE",
    });
    expect(purged.status).toBe(204);
    expect(await trashed("editor")).toEqual([]);
  });

  it("frees the track, and gives lyrics back only while the track has none", async () => {
    requireProject();
    const trackId = await mkTrack("Two Verses");
    const first = await mkNote("First verse", trackId);
    await request("owner", `/notes/${first.id}`, { method: "DELETE" });
    const second = await mkNote("Second verse", trackId);

    const lost = await json<{ linkLost: boolean; note: { track: unknown } }>(
      post(`/notes/${first.id}/restore`, {})
    );
    expect(lost).toMatchObject({ linkLost: true, note: { track: null } });
    expect((await request("viewer", `/notes/${second.id}`)).status).toBe(200);
    expect((await request("viewer", `/notes/${first.id}`)).status).toBe(404);
  });

  it("keeps an authorless verse for whoever unlinked it", async () => {
    requireProject();
    const trackId = await mkTrack("Orphan Verse");
    const note = await mkNote("Nobody's words", trackId, editor);
    await db.update(notes).set({ authorId: null }).where(eq(notes.id, note.id));
    const unlinked = await post(`/notes/${note.id}/unlink`, {});
    expect(await unlinked.json()).toBeNull();

    expect((await trashed("owner")).map((row) => row.id)).toContain(note.id);
    const back = await json<{ linkLost: boolean }>(
      post(`/notes/${note.id}/restore`, {})
    );
    expect(back.linkLost).toBe(false);
    expect((await request("viewer", `/notes/${note.id}`)).status).toBe(200);
  });
});

describe("the sweep", () => {
  it(`deletes for good after ${TRASH_DAYS} days and not before`, async () => {
    requireProject();
    const [old, recent] = [await mkTrack("Old"), await mkTrack("Recent")];
    const collectionId = await mkCollection("Old Record");
    const note = await mkNote("Old words");
    await remove({ kind: "track", id: old });
    await remove({ kind: "track", id: recent });
    await remove({ kind: "collection", id: collectionId });
    await request("owner", `/notes/${note.id}`, { method: "DELETE" });
    const age = (days: number) =>
      sql`now() - make_interval(days => ${days}::int)`;
    await db
      .update(trash)
      .set({ trashedAt: age(TRASH_DAYS + 1) })
      .where(
        sql`${trash.trackId} = ${old} or ${trash.collectionId} = ${collectionId} or ${trash.noteId} = ${note.id}`
      );
    await db
      .update(trash)
      .set({ trashedAt: age(TRASH_DAYS - 1) })
      .where(eq(trash.trackId, recent));

    expect(await sweepTrash()).toBeGreaterThanOrEqual(3);

    const left = await withTrash((tx) =>
      tx
        .select({ id: tracks.id })
        .from(tracks)
        .where(and(inArray(tracks.id, [old, recent])))
    );
    expect(left).toEqual([{ id: recent }]);
    const items = (await listTrash()).map((item) => `${item.kind} ${item.id}`);
    expect(items).toContain(`track ${recent}`);
    expect(items).not.toContain(`collection ${collectionId}`);
    expect((await post(`/notes/${note.id}/restore`, {})).status).toBe(404);
  });
});
