import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { app } from "../app.js";
import { db } from "../db/index.js";
import { assets } from "../db/schema/assets.js";
import { sharelinks } from "../db/schema/sharelinks.js";
import { trackAudios, tracks } from "../db/schema/tracks.js";
import {
  signUnlock,
  UNLOCK_MS,
  unlockCookieName,
} from "../lib/share-password.js";
import {
  baseUrl,
  cookieHeaders,
  distinctCallerEnv,
  setupSuite,
  signInAsGuest,
} from "../test/fixtures.js";
import {
  restoreInstancePolicy,
  stubInstancePolicy,
} from "../test/instance-policy.js";

// Every visitor here has the same address, so the buckets are made roomy; the
// one case about a bucket sets its own.
const ROOM = { burst: 500, perMinute: 500 };
beforeEach(() => {
  stubInstancePolicy({
    rateLimits: {
      "guest-signin": ROOM,
      "share-read": ROOM,
      "share-stream": ROOM,
      "share-comment": ROOM,
      "share-unlock": ROOM,
      "share-unlock-link": ROOM,
    },
  });
});
afterEach(() => {
  restoreInstancePolicy();
});

const suite = setupSuite("Share privacy");
const { owner, viewer, request, requireProject, mkTrack, mkCollection } = suite;

type Thread = {
  id: number;
  content: string;
  resolver: unknown;
  replies: { id: number; content: string }[];
}[];

async function mkShared(title: string) {
  const trackId = await mkTrack(title);
  const asset = await suite.uploadAsset(`${title}.jpeg`);
  const [audio] = await db
    .insert(trackAudios)
    .values({
      trackId,
      assetId: asset.id,
      version: 1,
      isPrimary: true,
      label: "team label",
      note: "team note",
    })
    .returning({ id: trackAudios.id });
  return { trackId, trackAudioId: audio!.id };
}

async function mkShare(
  entityId: number,
  body: Record<string, unknown> = {},
  entityType: "track" | "collection" = "track"
) {
  const res = await request("editor", "/share/connected", {
    method: "POST",
    body: JSON.stringify({ entityType, entityId, ...body }),
  });
  expect(res.status).toBe(201);
  return (await res.json()) as { token: string; expiresAt: string };
}

const patch = async (token: string, body: Record<string, unknown>) => {
  const res = await request("editor", `/share/${token}`, {
    method: "PATCH",
    body: JSON.stringify(body),
  });
  expect(res.status).toBe(200);
  return res;
};

/** A request as whoever holds `cookie`; none is a signed-out stranger. */
const visit = (path: string, cookie = "", init: RequestInit = {}) =>
  app.request(`${baseUrl}${path}`, {
    ...init,
    headers: { ...cookieHeaders(cookie), ...(init.headers ?? {}) },
  });

async function comment(
  token: string,
  cookie: string,
  body: { trackAudioId: number; content: string; parentId?: number }
) {
  const res = await visit(`/share/${token}/comments`, cookie, {
    method: "POST",
    body: JSON.stringify(body),
  });
  expect(res.status).toBe(201);
  return ((await res.json()) as { id: number }).id;
}

async function teamComment(
  trackAudioId: number,
  content: string,
  parentId?: number
) {
  const res = await request("owner", "/comments", {
    method: "POST",
    body: JSON.stringify({
      targetType: "track_audio",
      targetId: trackAudioId,
      content,
      parentId,
    }),
  });
  expect(res.status).toBe(201);
  return ((await res.json()) as { id: number }).id;
}

const thread = async (token: string, trackAudioId: number, cookie = "") => {
  const res = await visit(
    `/share/${token}/comments?id=${trackAudioId}`,
    cookie
  );
  expect(res.status).toBe(200);
  return (await res.json()) as Thread;
};

describe("what a guest sees of the team", () => {
  it("hides the team's comments until the sharer shows them", async () => {
    requireProject();
    const { trackId, trackAudioId } = await mkShared("Team Talk");
    await teamComment(trackAudioId, "the vocal is a mess");
    const { token } = await mkShare(trackId);

    expect(await thread(token, trackAudioId)).toEqual([]);
    await patch(token, { showTeamComments: true });
    expect(
      (await thread(token, trackAudioId)).map(({ content }) => content)
    ).toEqual(["the vocal is a mess"]);
    await patch(token, { showTeamComments: false });
    expect(await thread(token, trackAudioId)).toEqual([]);
  });

  it("gives a guest every reply in their own thread, and only this link's in another's", async () => {
    requireProject();
    const { trackId, trackAudioId } = await mkShared("Replies");
    const { token } = await mkShare(trackId);
    const asker = await signInAsGuest();
    const other = await signInAsGuest();
    const root = await comment(token, asker, {
      trackAudioId,
      content: "too loud?",
    });
    await teamComment(trackAudioId, "from the app", root);
    await comment(token, other, {
      trackAudioId,
      content: "I agree",
      parentId: root,
    });

    const replies = async (cookie: string) =>
      (await thread(token, trackAudioId, cookie))[0]!.replies.map(
        ({ content }) => content
      );
    expect(await replies(asker)).toEqual(["from the app", "I agree"]);
    expect(await replies(other)).toEqual(["I agree"]);
  });

  it("never shows one link's guests to another's, whatever the switch says", async () => {
    requireProject();
    const { trackId, trackAudioId } = await mkShared("Two Links");
    const label = await mkShare(trackId);
    const mixer = await mkShare(trackId, { showTeamComments: true });
    await comment(label.token, await signInAsGuest(), {
      trackAudioId,
      content: "from the label",
    });
    expect(await thread(mixer.token, trackAudioId)).toEqual([]);
  });

  it("does not take a guest's comment for the team's once its link is gone", async () => {
    requireProject();
    const { trackId, trackAudioId } = await mkShared("Deleted Link");
    const label = await mkShare(trackId);
    const mixer = await mkShare(trackId, { showTeamComments: true });
    await comment(label.token, await signInAsGuest(), {
      trackAudioId,
      content: "from the label",
    });
    await teamComment(trackAudioId, "from the team");
    await db.delete(sharelinks).where(eq(sharelinks.token, label.token));

    expect(
      (await thread(mixer.token, trackAudioId)).map(({ content }) => content)
    ).toEqual(["from the team"]);
  });

  it("answers for a hidden comment exactly as for one that does not exist", async () => {
    requireProject();
    const { trackId, trackAudioId } = await mkShared("Probe");
    const hidden = await teamComment(trackAudioId, "secret");
    const { token } = await mkShare(trackId);
    const guest = await signInAsGuest();

    for (const [path, method, body] of [
      ["", "POST", { trackAudioId, content: "hi", parentId: "ID" }],
      ["/ID", "PATCH", { content: "hi" }],
      ["/ID", "DELETE", undefined],
    ] as const) {
      const answers = await Promise.all(
        [hidden, 999_999_999].map(async (id) => {
          const res = await visit(
            `/share/${token}/comments${path.replace("ID", String(id))}`,
            guest,
            {
              method,
              body: body && JSON.stringify(body).replace('"ID"', String(id)),
            }
          );
          return [res.status, ((await res.json()) as { error: string }).error];
        })
      );
      expect(answers[0]![0]).toBe(404);
      expect(answers[0]).toEqual(answers[1]!);
    }
  });

  it("keeps a guest's reply readable once the comment above it is hidden", async () => {
    requireProject();
    const { trackId, trackAudioId } = await mkShared("Hidden Again");
    const root = await teamComment(trackAudioId, "team root");
    const { token } = await mkShare(trackId, { showTeamComments: true });
    const guest = await signInAsGuest();
    const reply = await comment(token, guest, {
      trackAudioId,
      content: "my answer",
      parentId: root,
    });
    await patch(token, { showTeamComments: false });
    expect(await thread(token, trackAudioId, guest)).toEqual([
      expect.objectContaining({ id: reply, content: "my answer", replies: [] }),
    ]);
  });

  it("lets a guest correct the name their comments stand under", async () => {
    requireProject();
    const { trackId, trackAudioId } = await mkShared("Share guest name");
    const { token } = await mkShare(trackId);
    const guest = await signInAsGuest();
    await comment(token, guest, { trackAudioId, content: "nice" });

    const renamed = await visit("/auth/update-user", guest, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: baseUrl },
      body: JSON.stringify({ name: "Gus Guest" }),
    });
    expect(renamed.status).toBe(200);
    expect(await thread(token, trackAudioId, guest)).toEqual([
      expect.objectContaining({
        user: expect.objectContaining({ name: "Gus Guest" }),
      }),
    ]);
  });

  it("does not name who on the team resolved a guest's comment", async () => {
    requireProject();
    const { trackId, trackAudioId } = await mkShared("Resolved");
    const { token } = await mkShare(trackId);
    const guest = await signInAsGuest();
    const id = await comment(token, guest, { trackAudioId, content: "fix it" });
    const resolved = await request("owner", `/comments/${id}/resolve`, {
      method: "POST",
    });
    expect(resolved.status).toBe(200);
    expect(await thread(token, trackAudioId, guest)).toEqual([
      expect.objectContaining({
        id,
        resolvedAt: expect.any(String),
        resolvedBy: null,
        resolver: null,
      }),
    ]);
  });

  it("sends a guest no label, note, private name or password hash", async () => {
    requireProject();
    const { trackId } = await mkShared("Team Only");
    const { token } = await mkShare(trackId, { label: "For the label" });
    const body = await (await visit(`/share/${token}`)).text();
    for (const secret of [
      "team label",
      "team note",
      "For the label",
      "passwordHash",
      "openCount",
      "createdBy",
    ]) {
      expect(body).not.toContain(secret);
    }
  });
});

describe("a share link's password", () => {
  const unlock = (token: string, password: string) =>
    visit(`/share/${token}/unlock`, "", {
      method: "POST",
      body: JSON.stringify({ password }),
    });
  const cookieOf = (res: Response) =>
    res.headers.get("set-cookie")!.split(";")[0]!;
  const codeOf = async (res: Response) => [
    res.status,
    ((await res.json()) as { code?: string }).code,
  ];

  it("gates everything the link serves, says nothing about the track, and opens it all once unlocked", async () => {
    requireProject();
    const { trackId, trackAudioId } = await mkShared("Locked Song");
    const { token } = await mkShare(trackId, {
      password: "open sesame",
      downloadsEnabled: true,
    });
    const paths = [
      `/share/${token}`,
      `/share/${token}/stream?id=${trackAudioId}`,
      `/share/${token}/stream?id=${trackAudioId}&download`,
      `/share/${token}/download`,
      `/share/${token}/cover/${trackAudioId}?w=64`,
      `/share/${token}/comments?id=${trackAudioId}`,
    ];
    const guest = await signInAsGuest();
    for (const path of paths) {
      for (const cookie of ["", guest, suite.outsider.cookie]) {
        const res = await visit(path, cookie);
        const body = await res.text();
        expect([path, res.status]).toEqual([path, 403]);
        expect(JSON.parse(body).code).toBe("password_required");
        expect(body).not.toContain("Locked Song");
      }
    }
    const post = await visit(`/share/${token}/comments`, guest, {
      method: "POST",
      body: JSON.stringify({ trackAudioId, content: "hi" }),
    });
    expect(await codeOf(post)).toEqual([403, "password_required"]);

    expect(await codeOf(await unlock(token, "wrong one"))).toEqual([
      403,
      "wrong_password",
    ]);
    const opened = await unlock(token, "open sesame");
    expect(opened.status).toBe(204);
    expect(opened.headers.get("set-cookie")).toMatch(/HttpOnly/i);
    expect(opened.headers.get("set-cookie")).toMatch(/SameSite=Lax/i);
    for (const path of paths) {
      const { status } = await visit(path, cookieOf(opened));
      // The track has no cover of its own to serve.
      expect([path, status]).toEqual([
        path,
        path.includes("cover") ? 404 : 200,
      ]);
    }
  });

  it("lets the team in without it", async () => {
    requireProject();
    const { trackId } = await mkShared("Team Knows");
    const { token } = await mkShare(trackId, { password: "open sesame" });
    expect((await visit(`/share/${token}`, viewer.cookie)).status).toBe(200);
  });

  it("locks earlier visitors out when it changes, and lets anyone in when it goes", async () => {
    requireProject();
    const { trackId } = await mkShared("Changed");
    const { token } = await mkShare(trackId, { password: "first one" });
    const cookie = cookieOf(await unlock(token, "first one"));
    expect((await visit(`/share/${token}`, cookie)).status).toBe(200);

    await patch(token, { password: "second one" });
    expect((await visit(`/share/${token}`, cookie)).status).toBe(403);
    await patch(token, { password: null });
    expect((await visit(`/share/${token}`)).status).toBe(200);
  });

  it("refuses an unlock that is forged, out of date, or another link's", async () => {
    requireProject();
    const { trackId } = await mkShared("Forged");
    const { token } = await mkShare(trackId, { password: "open sesame" });
    const other = await mkShare(trackId, { password: "open sesame" });
    const [row] = await db
      .select({ hash: sharelinks.passwordHash })
      .from(sharelinks)
      .where(eq(sharelinks.token, token));
    const good = signUnlock(token, row!.hash!);
    const [stamp, mac] = good.split(".") as [string, string];
    const read = async (value: string) =>
      (await visit(`/share/${token}`, `${unlockCookieName(token)}=${value}`))
        .status;

    expect(await read(good)).toBe(200);
    expect(await read(`${Number(stamp) + 1}.${mac}`)).toBe(403);
    expect(await read(`${stamp}.`)).toBe(403);
    expect(
      await read(signUnlock(token, row!.hash!, Date.now() - UNLOCK_MS))
    ).toBe(403);
    expect(
      await read(
        cookieOf(await unlock(other.token, "open sesame")).split("=")[1]!
      )
    ).toBe(403);
  });

  it("tells the people managing the link that it has one, and never what it is", async () => {
    requireProject();
    const { trackId } = await mkShared("Never Returned");
    const { token } = await mkShare(trackId, { password: "open sesame" });
    const body = await (
      await request("owner", `/share?entityType=track&entityId=${trackId}`)
    ).text();
    expect(JSON.parse(body)).toEqual([
      expect.objectContaining({ token, hasPassword: true }),
    ]);
    expect(body).not.toContain("open sesame");
    expect(body).not.toContain("passwordHash");
  });

  it("limits how often a password can be tried", async () => {
    requireProject();
    const { trackId } = await mkShared("Guessed");
    const { token } = await mkShare(trackId, { password: "open sesame" });
    stubInstancePolicy({
      rateLimits: { "share-unlock": { burst: 3, perMinute: 1 } },
    });
    const statuses: number[] = [];
    for (let i = 0; i < 5; i++) {
      statuses.push((await unlock(token, `guess ${i}`)).status);
    }
    expect(statuses).toContain(429);
    expect((await unlock(token, "open sesame")).status).toBe(429);
  });

  it("does not let one stranger's guesses shut out the people who know it", async () => {
    requireProject();
    const { trackId } = await mkShared("Besieged");
    const { token } = await mkShare(trackId, { password: "open sesame" });
    restoreInstancePolicy();
    const tryFrom = async (caller: object, password: string) =>
      (
        await app.request(
          `${baseUrl}/share/${token}/unlock`,
          {
            method: "POST",
            headers: cookieHeaders(""),
            body: JSON.stringify({ password }),
          },
          caller
        )
      ).status;

    const address = { address: crypto.randomUUID(), family: "IPv4" };
    const stranger = { requestIP: () => address };
    const statuses: number[] = [];
    for (let i = 0; i < 25; i++) {
      statuses.push(await tryFrom(stranger, `guess ${i}`));
    }
    expect(statuses.at(-1)).toBe(429);
    expect(await tryFrom(distinctCallerEnv(), "open sesame")).toBe(204);
  });

  it("limits how often everyone together can try one link", async () => {
    requireProject();
    const { trackId } = await mkShared("Mobbed");
    const { token } = await mkShare(trackId, { password: "open sesame" });
    stubInstancePolicy({
      rateLimits: {
        "share-unlock": ROOM,
        "share-unlock-link": { burst: 30, perMinute: 10 },
      },
    });
    // The checks take long enough for a try or two to come back meanwhile.
    for (let i = 0; i < 35; i++) await unlock(token, `guess ${i}`);
    expect((await unlock(token, "open sesame")).status).toBe(429);
  });
});

describe("what a share says about its files", () => {
  it("names neither the uploaded file nor where it is stored, live or frozen", async () => {
    requireProject();
    const { trackId, trackAudioId } = await mkShared("Public Title");
    const live = await mkShare(trackId);
    const frozen = await request("editor", "/share/snapshot", {
      method: "POST",
      body: JSON.stringify({ entityType: "track", entityId: trackId }),
    });
    expect(frozen.status).toBe(201);
    await db
      .update(assets)
      .set({ name: "secret working title.jpeg" })
      .where(
        eq(
          assets.id,
          db
            .select({ id: trackAudios.assetId })
            .from(trackAudios)
            .where(eq(trackAudios.id, trackAudioId))
        )
      );

    for (const { token } of [
      live,
      (await frozen.json()) as { token: string },
    ]) {
      const body = (await (await visit(`/share/${token}`)).json()) as {
        tracks: { title: string; trackAudio: Record<string, unknown> }[];
      };
      expect(body.tracks[0]!.title).toBe("Public Title");
      expect(body.tracks[0]!.trackAudio).not.toHaveProperty("name");
      expect(body.tracks[0]!.trackAudio).not.toHaveProperty("assetPath");

      const played = await visit(`/share/${token}/stream?id=${trackAudioId}`);
      expect(played.status).toBe(200);
      expect(played.headers.get("content-disposition") ?? "").not.toContain(
        "secret"
      );
    }
  });
});

describe("knowing a link was opened", () => {
  const open = (token: string, cookie = "", userAgent = "Mozilla/5.0") =>
    visit(`/share/${token}/opened`, cookie, {
      method: "POST",
      headers: { "User-Agent": userAgent },
    });
  const counted = async (trackId: number) => {
    const [link] = (await (
      await request("editor", `/share?entityType=track&entityId=${trackId}`)
    ).json()) as { openCount: number; lastOpenedAt: string | null }[];
    return link!;
  };

  it("counts strangers and guests, and not the team, preview robots or a locked page", async () => {
    requireProject();
    const { trackId } = await mkShared("Opened");
    const { token } = await mkShare(trackId);
    expect(await counted(trackId)).toMatchObject({
      openCount: 0,
      lastOpenedAt: null,
    });

    expect((await open(token, viewer.cookie)).status).toBe(204);
    expect((await open(token, owner.cookie)).status).toBe(204);
    expect((await open(token, "", "Slackbot-LinkExpanding 1.0")).status).toBe(
      204
    );
    expect((await counted(trackId)).openCount).toBe(0);

    expect((await open(token)).status).toBe(204);
    expect((await open(token, await signInAsGuest())).status).toBe(204);
    const seen = await counted(trackId);
    expect(seen.openCount).toBe(2);
    expect(seen.lastOpenedAt).not.toBeNull();

    await patch(token, { password: "open sesame" });
    expect((await open(token)).status).toBe(403);
    expect((await counted(trackId)).openCount).toBe(2);
  });
});

describe("managing share links", () => {
  it("lists a project's links to its editors and nobody below", async () => {
    requireProject();
    const { trackId } = await mkShared("Everywhere");
    const collectionId = await mkCollection("Everywhere EP");
    const onTrack = await mkShare(trackId, { label: "For Mia" });
    const onCollection = await mkShare(collectionId, {}, "collection");
    await patch(onCollection.token, { enabled: false });

    const path = `/projects/${suite.projectId}/sharelinks`;
    expect((await request("anonymous", path)).status).toBe(401);
    expect((await request("outsider", path)).status).toBe(404);
    expect((await request("viewer", path)).status).toBe(403);
    const links = (await (await request("editor", path)).json()) as {
      token: string;
    }[];
    expect(links).toContainEqual(
      expect.objectContaining({
        token: onTrack.token,
        entityTitle: "Everywhere",
        label: "For Mia",
        enabled: true,
        createdByName: expect.any(String),
      })
    );
    expect(links).toContainEqual(
      expect.objectContaining({
        token: onCollection.token,
        entityTitle: "Everywhere EP",
        enabled: false,
      })
    );
  });

  it("shows a track the collection links it is shared through, while they work", async () => {
    requireProject();
    const { trackId } = await mkShared("Inside");
    const collectionId = await mkCollection("Outside EP");
    await request("owner", `/collections/${collectionId}/tracks`, {
      method: "POST",
      body: JSON.stringify({ trackId, trackNumber: 1 }),
    });
    const link = await mkShare(collectionId, {}, "collection");
    const listed = async () =>
      (await (
        await request("editor", `/share?entityType=track&entityId=${trackId}`)
      ).json()) as { token: string; entityType: string }[];
    expect(await listed()).toEqual([
      expect.objectContaining({
        token: link.token,
        entityType: "collection",
        entityTitle: "Outside EP",
      }),
    ]);
    await patch(link.token, { enabled: false });
    expect(await listed()).toEqual([]);
  });

  it("refuses an expiry already past, and leaves an expired link's alone when something else changes", async () => {
    requireProject();
    const { trackId } = await mkShared("Too Late");
    const past = new Date("2020-01-01").toISOString();
    const born = await request("editor", "/share/connected", {
      method: "POST",
      body: JSON.stringify({
        entityType: "track",
        entityId: trackId,
        expiresAt: past,
      }),
    });
    expect(born.status).toBe(400);

    const { token } = await mkShare(trackId);
    const moved = await request("editor", `/share/${token}`, {
      method: "PATCH",
      body: JSON.stringify({ expiresAt: past }),
    });
    expect(moved.status).toBe(400);

    await db
      .update(sharelinks)
      .set({ expiresAt: new Date(past) })
      .where(eq(sharelinks.token, token));
    await patch(token, { label: "Old", expiresAt: past });
  });

  it("shares a track with no audio as an empty page rather than an error", async () => {
    requireProject();
    const trackId = await mkTrack("Silent");
    const { token } = await mkShare(trackId);
    const read = await visit(`/share/${token}`);
    expect(read.status).toBe(200);
    expect(await read.json()).toMatchObject({ title: "Silent", tracks: [] });
  });
});

describe("whose music a share is", () => {
  const byOf = async (token: string) =>
    ((await (await visit(`/share/${token}`)).json()) as { by: string }).by;

  it("names the artists, and the project when there are none", async () => {
    requireProject();
    const { trackId } = await mkShared("Credited");
    const { token } = await mkShare(trackId);
    await db.update(tracks).set({ artists: [] }).where(eq(tracks.id, trackId));
    expect(await byOf(token)).toStartWith("Share privacy");
    await db
      .update(tracks)
      .set({ artists: ["Mia", "Oh No"] })
      .where(eq(tracks.id, trackId));
    expect(await byOf(token)).toBe("Mia, Oh No");
  });

  it("freezes the artists into a snapshot", async () => {
    requireProject();
    const { trackId } = await mkShared("Frozen Credit");
    await db
      .update(tracks)
      .set({ artists: ["Before"] })
      .where(eq(tracks.id, trackId));
    const res = await request("editor", "/share/snapshot", {
      method: "POST",
      body: JSON.stringify({ entityType: "track", entityId: trackId }),
    });
    const { token } = (await res.json()) as { token: string };
    await db
      .update(tracks)
      .set({ artists: ["After"] })
      .where(eq(tracks.id, trackId));
    expect(await byOf(token)).toBe("Before");
  });
});

describe("downloading a whole share", () => {
  it("zips every track under its own number, only where downloads are allowed", async () => {
    requireProject();
    const collectionId = await mkCollection("Zipped EP");
    for (const [index, title] of ["Zip B", "No audio", "Zip A"].entries()) {
      const trackId =
        title === "No audio"
          ? await mkTrack(title)
          : (await mkShared(title)).trackId;
      await request("owner", `/collections/${collectionId}/tracks`, {
        method: "POST",
        body: JSON.stringify({ trackId, trackNumber: index + 1 }),
      });
    }
    const { token } = await mkShare(
      collectionId,
      { downloadsEnabled: false },
      "collection"
    );
    expect((await visit(`/share/${token}/download`)).status).toBe(403);

    await patch(token, { downloadsEnabled: true });
    const res = await visit(`/share/${token}/download`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toContain("Zipped EP.zip");
    const names = new TextDecoder("latin1")
      .decode(await res.arrayBuffer())
      .match(/0\d Zip [AB]\.jpeg/g);
    expect([...new Set(names)]).toEqual(["01 Zip B.jpeg", "03 Zip A.jpeg"]);
  });
});
