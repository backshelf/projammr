import { eq, inArray, sql } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, spyOn } from "bun:test";
import { db } from "../index.js";
import { assets } from "../schema/assets.js";
import { users } from "../schema/auth.js";
import { collections, collectionTracks } from "../schema/collections.js";
import { comments } from "../schema/comments.js";
import { images } from "../schema/images.js";
import { entityLabels, labels } from "../schema/labels.js";
import { machines } from "../schema/machines.js";
import { notes } from "../schema/notes.js";
import { projects } from "../schema/projects.js";
import { branches, commits, repoMachines, repos } from "../schema/repos.js";
import { saves } from "../schema/saves.js";
import { sessionSamples } from "../schema/session-samples.js";
import { sessions } from "../schema/sessions.js";
import { statuses } from "../schema/statuses.js";
import { trackAudios, tracks } from "../schema/tracks.js";
import { notesMasterKeys } from "../../lib/env.js";
import { newEnvelope, scopeFor, sealJson } from "../../lib/notes-crypto.js";
import { getCollectionsPage } from "../../entities/collection/queries.js";
import { getSessionsPage } from "../../entities/session/queries.js";
import { getTracksPage } from "../../entities/track/queries.js";
import { seedScale } from "../../test/priority.js";
import {
  ALL_SEARCH_TYPES,
  LINKED_LYRICS_SCAN_LIMIT,
  SEARCH_WORKER_CONCURRENCY,
  searchComments,
  searchProject,
  searchTracks,
} from "./search.js";

/**
 * All rows live under one seeded project (plus one row in a second project,
 * to prove scoping works). Deleted in afterAll via the project's cascade.
 */
let projectId: number;
let priorityId: number;
let otherProjectId: number;
let authorUserId: string;
let commentTrackId: number;
let commentCollectionId: number;
let commentSessionId: number;
let commentTrackAudioId: number;
let commentAudioParentTrackId: number;
let otherProjectTrackId: number;
let ownImageTrackId: number;
let inheritedImageTrackId: number;
let imagedCollectionId: number;
let artistTrackId: number;
let lyricsTrackId: number;
let studioSessionId: number;
let studioRepoId: number;
let studioCommitId: number;
let studioSaveId: number;

const COMMENT_MARKER = "xylophone-marker";

/**
 * A block of tracks big enough that returning every match would be visible:
 * `BULK_MATCHING` of them match `BULK_MATCH_TITLE` and the rest match nothing,
 * so a searcher that trims in JS would have to carry 50 rows out of the
 * database to hand back 8.
 */
const BULK_MATCH_TITLE = "Marimba Sketch";
const BULK_MATCHING = 50;
const BULK_TOTAL = 300;

/** The statement text of one spied `Client.prototype.query` call. */
function sqlTextOf(call: unknown[]): string {
  const [first] = call;
  if (typeof first === "string") return first;
  if (first != null && typeof first === "object" && "text" in first) {
    return String((first as { text: unknown }).text);
  }
  return "";
}

beforeAll(async () => {
  const unique = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const [author] = await db
    .insert(users)
    .values({
      id: `search-user-${unique}`,
      name: "Search Tester",
      email: `search-${unique}@example.com`,
      emailVerified: true,
    })
    .returning({ id: users.id });
  authorUserId = author!.id;

  const [project] = await db
    .insert(projects)
    .values({ name: `Search Test ${unique}` })
    .returning({ id: projects.id });
  projectId = project!.id;
  priorityId = await seedScale(projectId);

  const [otherProject] = await db
    .insert(projects)
    .values({ name: `Search Test Other ${unique}` })
    .returning({ id: projects.id });
  otherProjectId = otherProject!.id;
  const otherPriorityId = await seedScale(otherProjectId);

  const blockNoteNotes = (...lines: string[]) =>
    lines.map((text) => ({
      type: "paragraph",
      content: [{ type: "text", text, styles: {} }],
    }));

  await db.insert(tracks).values([
    { title: "Low Tide", artists: [], projectId, priorityId },
    {
      title: "Midnight Over The Harbor (Demo Mix)",
      artists: [],
      projectId,
      priorityId,
    },
    {
      title: "Untitled Session Sketch",
      artists: [],
      notes: blockNoteNotes("revisit the low tide bridge section"),
      projectId,
      priorityId,
    },
    {
      title: "Other Project Track",
      artists: [],
      projectId: otherProjectId,
      priorityId: otherPriorityId,
    },
  ]);

  const [artistTrack] = await db
    .insert(tracks)
    .values({
      title: "Velvet Horizon",
      artists: ["Klara Moon", "Sable Drift"],
      isrc: "USRC17607839",
      projectId,
      priorityId,
    })
    .returning({ id: tracks.id });
  artistTrackId = artistTrack!.id;

  const [vinylLabel] = await db
    .insert(labels)
    .values({ name: "needs-mastering", colourHex: "#556677", projectId })
    .returning({ id: labels.id });
  await db.insert(entityLabels).values({
    labelId: vinylLabel!.id,
    entityType: "track",
    entityId: artistTrackId,
  });

  const [lyricsTrack] = await db
    .insert(tracks)
    .values({
      title: "Paper Lanterns",
      artists: [],
      projectId,
      priorityId,
    })
    .returning({ id: tracks.id });
  lyricsTrackId = lyricsTrack!.id;

  const scope = scopeFor(authorUserId, projectId);
  const { dataKey, envelope } = newEnvelope(notesMasterKeys, scope);
  await db.insert(notes).values({
    authorId: authorUserId,
    trackId: lyricsTrackId,
    keyScope: envelope.keyScope,
    keyVersion: envelope.keyVersion,
    wrappedKey: envelope.wrappedKey,
    summary: sealJson(dataKey, {
      title: "Lantern Verse",
      preview: "hold the light",
    }),
    // Past the title and the preview: a search reads the whole text.
    body: sealJson(
      dataKey,
      blockNoteNotes(
        "Lantern Verse",
        "hold the light",
        "underneath the neon pier we count the satellites"
      )
    ),
  });

  await db.insert(collections).values([
    {
      title: "Reference EP",
      upc: "190295847123",
      notes: blockNoteNotes("summer tape master sequence"),
      projectId,
      priorityId,
    },
    {
      title: "Low Tide Anthology",
      projectId,
      priorityId,
    },
  ]);

  // A collection with its own image, and a track that has no image of its
  // own but belongs to that collection — proves the fallback chain (own →
  // first collection → project) resolves the collection's artwork.
  const [imagedCollection] = await db
    .insert(collections)
    .values({ title: "Imaged Collection", projectId, priorityId })
    .returning({ id: collections.id });
  imagedCollectionId = imagedCollection!.id;

  await db.insert(images).values({
    assetPath: "images/collection-cover.png",
    name: "collection-cover.png",
    type: "image/png",
    size: 1,
    projectId,
    accentHue: 210,
    accentChroma: 0.1,
    accentHex: "#336699",
  });
  await db
    .update(collections)
    .set({ image: "images/collection-cover.png" })
    .where(eq(collections.id, imagedCollectionId));

  await db.insert(images).values({
    assetPath: "images/track-cover.png",
    name: "track-cover.png",
    type: "image/png",
    size: 1,
    projectId,
    accentHue: 30,
    accentChroma: 0.15,
    accentHex: "#cc7722",
  });
  const [ownImageTrack] = await db
    .insert(tracks)
    .values({
      title: "Own Image Track",
      artists: [],
      projectId,
      priorityId,
      image: "images/track-cover.png",
    })
    .returning({ id: tracks.id });
  ownImageTrackId = ownImageTrack!.id;

  const [inheritedImageTrack] = await db
    .insert(tracks)
    .values({
      title: "Inherited Image Track",
      artists: [],
      projectId,
      priorityId,
    })
    .returning({ id: tracks.id });
  inheritedImageTrackId = inheritedImageTrack!.id;
  await db.insert(collectionTracks).values({
    collectionId: imagedCollectionId,
    trackId: inheritedImageTrackId,
  });

  const manySessionNames = Array.from(
    { length: 10 },
    (_, i) => `Bounce Take ${i + 1}`
  );
  await db.insert(sessions).values(
    manySessionNames.map((name) => ({
      name,
      daw: "ableton",
      dawName: "Ableton Live",
      projectId,
      priorityId,
    }))
  );

  // Studio search fixtures: repo, machine path, session with structure (plugins), samples, branch + commit.
  const [machine] = await db
    .insert(machines)
    .values({
      id: `machine-${unique}`,
      userId: authorUserId,
      name: "Studio Mac",
      platform: "macos",
      appVersion: "0.10.0",
      lastSeenAt: new Date(),
    })
    .returning({ id: machines.id });

  const [repo] = await db
    .insert(repos)
    .values({
      projectId,
      name: "Canopy Project",
      createdBy: authorUserId,
    })
    .returning({ id: repos.id });
  studioRepoId = repo!.id;

  await db.insert(repoMachines).values({
    repoId: studioRepoId,
    machineId: machine!.id,
    localPath: "/Users/spencer/Music/Canopy Project",
  });

  const [studioSession] = await db
    .insert(sessions)
    .values({
      name: "Canopy Synth Jam",
      daw: "ableton",
      dawName: "Ableton Live",
      localFilepath: "/Users/spencer/Music/Canopy Project/canopy_synth_jam.als",
      tempo: "124",
      rootNote: "F#",
      scale: "Minor",
      main: true,
      trackId: artistTrackId,
      repoId: studioRepoId,
      projectId,
      priorityId,
      structure: {
        tracks: [
          {
            kind: "midi",
            name: "Lead",
            devices: ["Serum 2", "Echo"],
          },
        ],
        plugins: {
          "Serum 2": { host: "vst3", manufacturer: "Xfer Records" },
        },
      },
    })
    .returning({ id: sessions.id });
  studioSessionId = studioSession!.id;

  await db.insert(sessionSamples).values([
    {
      sessionId: studioSessionId,
      projectId,
      path: "/Samples/Drums/linndrum_snare_04.wav",
      kind: "outside",
      status: "missing",
      position: 0,
    },
  ]);

  const [save] = await db
    .insert(saves)
    .values({
      sessionId: studioSessionId,
      projectId,
      fileUpdatedAt: new Date(),
      source: "dit",
    })
    .returning({ id: saves.id });
  studioSaveId = save!.id;

  const [branch] = await db
    .insert(branches)
    .values({
      sessionId: studioSessionId,
      name: "chorus-rework",
    })
    .returning({ id: branches.id });

  const [commit] = await db
    .insert(commits)
    .values({
      repoId: studioRepoId,
      sessionId: studioSessionId,
      branchId: branch!.id,
      hash: `hash-${unique}`,
      saveId: studioSaveId,
      message: "tucked sub bass under the chorus kick",
      authorId: authorUserId,
      machineName: "Studio Mac",
      kind: "user",
      committedAt: new Date(),
    })
    .returning({ id: commits.id });
  studioCommitId = commit!.id;

  await db.insert(assets).values([
    {
      name: "reference.wav",
      type: "audio/wav",
      size: 1,
      assetPath: `assets/reference-${unique}.wav`,
      projectId,
    },
  ]);

  await db.insert(tracks).values(
    Array.from({ length: BULK_TOTAL }, (_, i) => ({
      title:
        i < BULK_MATCHING
          ? `${BULK_MATCH_TITLE} ${i + 1}`
          : `Unrelated Bulk ${i + 1}`,
      artists: [] as string[],
      projectId,
      priorityId,
    }))
  );

  const [commentTrack] = await db
    .insert(tracks)
    .values({
      title: "Comment Target Track",
      artists: [],
      projectId,
      priorityId,
    })
    .returning({ id: tracks.id });
  commentTrackId = commentTrack!.id;

  const [commentCollection] = await db
    .insert(collections)
    .values({ title: "Comment Target Collection", projectId, priorityId })
    .returning({ id: collections.id });
  commentCollectionId = commentCollection!.id;

  const [commentSession] = await db
    .insert(sessions)
    .values({
      name: "Comment Target Session",
      daw: "ableton",
      projectId,
      priorityId,
    })
    .returning({ id: sessions.id });
  commentSessionId = commentSession!.id;

  const [audioAsset] = await db
    .insert(assets)
    .values({
      name: "comment-audio.wav",
      type: "audio/wav",
      size: 1,
      assetPath: `assets/comment-audio-${unique}.wav`,
      projectId,
    })
    .returning({ id: assets.id });

  const [commentAudioParentTrack] = await db
    .insert(tracks)
    .values({
      title: "Comment Audio Parent Track",
      artists: [],
      projectId,
      priorityId,
    })
    .returning({ id: tracks.id });
  commentAudioParentTrackId = commentAudioParentTrack!.id;

  const [trackAudio] = await db
    .insert(trackAudios)
    .values({
      trackId: commentAudioParentTrack!.id,
      assetId: audioAsset!.id,
      version: 2,
    })
    .returning({ id: trackAudios.id });
  commentTrackAudioId = trackAudio!.id;

  const [otherProjectTrack] = await db
    .insert(tracks)
    .values({
      title: "Cross-Project Comment Track",
      artists: [],
      projectId: otherProjectId,
      priorityId: otherPriorityId,
    })
    .returning({ id: tracks.id });
  otherProjectTrackId = otherProjectTrack!.id;

  await db.insert(comments).values([
    {
      targetType: "collection",
      targetId: commentCollectionId,
      projectId,
      content: `notes about ${COMMENT_MARKER} mixing`,
    },
    {
      targetType: "track",
      targetId: commentTrackId,
      projectId,
      content: `the ${COMMENT_MARKER} arrangement needs work`,
    },
    {
      targetType: "session",
      targetId: commentSessionId,
      projectId,
      content: `${COMMENT_MARKER} tempo drifted here`,
    },
    {
      targetType: "track_audio",
      targetId: commentTrackAudioId,
      projectId,
      content: `${COMMENT_MARKER} clip at this point`,
      positionMs: 65000,
    },
    {
      targetType: "project",
      targetId: projectId,
      projectId,
      content: `project-level ${COMMENT_MARKER} note`,
    },
    {
      targetType: "track",
      targetId: otherProjectTrackId,
      projectId: otherProjectId,
      content: `${COMMENT_MARKER} comment on a track in another project`,
    },
  ]);
});

afterAll(async () => {
  const ids = [projectId, otherProjectId];
  await db
    .delete(comments)
    .where(
      inArray(comments.targetId, [
        commentCollectionId,
        commentTrackId,
        commentSessionId,
        commentTrackAudioId,
        projectId,
        otherProjectTrackId,
      ])
    );
  await db.delete(trackAudios).where(eq(trackAudios.id, commentTrackAudioId));
  await db.delete(notes).where(eq(notes.authorId, authorUserId));
  await db.delete(projects).where(inArray(projects.id, ids));
  await db.delete(users).where(eq(users.id, authorUserId));
});

describe("searchComments", () => {
  it("finds comments across all five target types (including project and track_audio version/timecode), isolated to the project", async () => {
    const results = await searchComments(projectId, COMMENT_MARKER, 20);

    expect(results.length).toBe(5);
    expect(results.every((r) => r.type === "comment" && r.isComment)).toBe(
      true
    );
    expect(results.every((r) => r.projectId === projectId)).toBe(true);
    expect(results.some((r) => r.parentId === otherProjectTrackId)).toBe(false);

    expect(
      results.some(
        (r) =>
          r.parentType === "collection" && r.parentId === commentCollectionId
      )
    ).toBe(true);
    expect(
      results.some(
        (r) => r.parentType === "track" && r.parentId === commentTrackId
      )
    ).toBe(true);
    expect(
      results.some(
        (r) => r.parentType === "session" && r.parentId === commentSessionId
      )
    ).toBe(true);
    expect(
      results.some(
        (r) => r.parentType === "project" && r.parentId === projectId
      )
    ).toBe(true);

    const audioComment = results.find(
      (r) =>
        r.parentType === "track" && r.parentId === commentAudioParentTrackId
    );
    expect(audioComment?.positionMs).toBe(65000);
    expect(audioComment?.audioVersion).toBe(2);
    expect(audioComment?.subtitle).toBe("1:05 · v2");
  });

  it("scopes to the project in SQL using a bounded number of queries", async () => {
    const querySpy = spyOn(pg.Client.prototype, "query");
    querySpy.mockClear();

    await searchComments(projectId, COMMENT_MARKER, 20);

    const selects = querySpy.mock.calls.filter((call) =>
      /^\s*select/i.test(sqlTextOf(call))
    );
    expect(selects.length).toBeLessThanOrEqual(4);

    const commentStatement = querySpy.mock.calls
      .map(sqlTextOf)
      .find((text) => /from "comments"/i.test(text));
    expect(commentStatement).toMatch(/"comments"\."project_id"/);
    querySpy.mockRestore();
  });
});

describe("searchProject", () => {
  it("handles 1-char word-prefix, short substrings inside long titles, multi-word out-of-order, and typos", async () => {
    expect(await searchProject(projectId, "   ", ["track"], 20)).toEqual([]);

    const single = await searchProject(projectId, "l", ["track"], 20);
    expect(single.some((r) => r.title === "Low Tide")).toBe(true);

    const shortSub = await searchProject(projectId, "harbor", ["track"], 20);
    expect(
      shortSub.some((r) => r.title === "Midnight Over The Harbor (Demo Mix)")
    ).toBe(true);

    const reversed = await searchProject(projectId, "tide low", ["track"], 20);
    expect(reversed[0]?.title).toBe("Low Tide");

    const exact = await searchProject(projectId, "Low Tide", ["track"], 20);
    expect(exact[0]?.title).toBe("Low Tide");

    const typo = await searchProject(projectId, "lwo tide", ["track"], 20);
    expect(typo.some((r) => r.title === "Low Tide")).toBe(true);

    const titleHit = exact.findIndex((r) => r.title === "Low Tide");
    const bodyHit = exact.findIndex(
      (r) => r.title === "Untitled Session Sketch"
    );
    expect(titleHit).toBeGreaterThanOrEqual(0);
    expect(bodyHit).toBeGreaterThan(titleHit);
  });

  it("matches tracks by artist, label, and linked lyrics, and enriches studio metadata", async () => {
    const byArtist = await searchProject(
      projectId,
      "Klara Moon",
      ["track"],
      20
    );
    const trackHit = byArtist.find((r) => r.id === artistTrackId);
    expect(trackHit).toBeDefined();
    expect(trackHit?.artists).toEqual(["Klara Moon", "Sable Drift"]);
    expect(trackHit?.bpm).toBe("124");
    expect(trackHit?.musicalKey).toBe("F# Minor");
    expect(trackHit?.status?.name).toBeTruthy();

    const byLabel = await searchProject(
      projectId,
      "needs-mastering",
      ["track"],
      20
    );
    expect(byLabel.some((r) => r.id === artistTrackId)).toBe(true);

    const byLyrics = await searchProject(
      projectId,
      "satellites",
      ["track"],
      20
    );
    const lyricHit = byLyrics.find((r) => r.id === lyricsTrackId);
    expect(lyricHit?.matchedField).toBe("lyrics");
    expect(lyricHit?.snippet).toContain("satellites");
  });

  it("guesses at spelling only when nothing holds the words, and never in a comment", async () => {
    const titles = async (query: string) =>
      (await searchProject(projectId, query, ALL_SEARCH_TYPES, 50)).map(
        (hit) => hit.title
      );

    // "Velvet Horizons" resembles nothing exactly, so the near title is offered.
    expect(await titles("velvt horizn")).toContain("Velvet Horizon");
    // The words are there, so only rows that hold them are.
    expect(await titles("velvet horizon")).toEqual(["Velvet Horizon"]);

    const [comment] = await db
      .insert(comments)
      .values({
        userId: authorUserId,
        content: "Can we get a radio edit",
        projectId,
        targetType: "track",
        targetId: commentTrackId,
      })
      .returning({ id: comments.id });
    try {
      const near = await searchProject(projectId, "can wee", ["comment"], 50);
      expect(near).toEqual([]);
      const held = await searchProject(projectId, "radio", ["comment"], 50);
      expect(held.map((hit) => hit.id)).toEqual([comment!.id]);
    } finally {
      await db.delete(comments).where(eq(comments.id, comment!.id));
    }
  });

  it("matches a track by the status, tempo and key its row prints", async () => {
    const [mastering] = await db
      .insert(statuses)
      .values({ projectId, name: "Mastering", colourHex: "#aabbcc" })
      .returning({ id: statuses.id });
    const [before] = await db
      .select({ statusId: tracks.statusId })
      .from(tracks)
      .where(eq(tracks.id, artistTrackId));
    await db
      .update(tracks)
      .set({ statusId: mastering!.id })
      .where(eq(tracks.id, artistTrackId));

    try {
      const find = (query: string) =>
        searchProject(projectId, query, ["track"], 20);
      const byStatus = await find("mastering");
      expect(
        byStatus.find((hit) => hit.id === artistTrackId)?.status?.name
      ).toBe("Mastering");
      for (const query of ["124", "124 bpm", "f# min", "F# Minor"]) {
        expect((await find(query)).map((hit) => hit.id)).toContain(
          artistTrackId
        );
      }
      for (const query of ["125 bpm", "a minor"]) {
        expect((await find(query)).map((hit) => hit.id)).not.toContain(
          artistTrackId
        );
      }
    } finally {
      await db
        .update(tracks)
        .set({ statusId: before!.statusId })
        .where(eq(tracks.id, artistTrackId));
      await db.delete(statuses).where(eq(statuses.id, mastering!.id));
    }
  });

  it("matches the tempo and key a track was given over its set's", async () => {
    const find = async (query: string) =>
      (await searchProject(projectId, query, ["track"], 20)).map(
        (hit) => hit.id
      );
    await db
      .update(tracks)
      .set({ tempo: "97", rootNote: "A", scale: "Minor" })
      .where(eq(tracks.id, artistTrackId));

    try {
      expect(await find("97 bpm")).toContain(artistTrackId);
      expect(await find("a minor")).toContain(artistTrackId);
      expect(await find("124 bpm")).not.toContain(artistTrackId);
      expect(await find("f# minor")).not.toContain(artistTrackId);
    } finally {
      await db
        .update(tracks)
        .set({ tempo: null, rootNote: null, scale: null })
        .where(eq(tracks.id, artistTrackId));
    }
  });

  it("matches a sharp key detected in the audio, which is spelt with ♯", async () => {
    await db
      .update(trackAudios)
      .set({ musicalKey: "F♯ minor" })
      .where(eq(trackAudios.id, commentTrackAudioId));

    try {
      const hits = await searchProject(projectId, "f# minor", ["track"], 20);
      expect(hits.map((hit) => hit.id)).toContain(commentAudioParentTrackId);
    } finally {
      await db
        .update(trackAudios)
        .set({ musicalKey: null })
        .where(eq(trackAudios.id, commentTrackAudioId));
    }
  });

  it("searches studio repos, commits, plugins (name + manufacturer), and samples (with missing flag)", async () => {
    const repoHits = await searchProject(projectId, "Canopy", ["repo"], 10);
    expect(repoHits.find((r) => r.id === studioRepoId)?.subtitle).toBe("1 set");

    const commitHits = await searchProject(
      projectId,
      "sub bass",
      ["commit"],
      10
    );
    const commitHit = commitHits.find((r) => r.id === studioCommitId);
    expect(commitHit).toBeDefined();
    expect(commitHit?.parentId).toBe(studioSessionId);
    expect(commitHit?.saveId).toBe(studioSaveId);
    expect(commitHit?.trackId).toBe(artistTrackId);
    expect(commitHit?.branch).toBe("chorus-rework");

    const pluginByName = await searchProject(
      projectId,
      "Serum",
      ["plugin"],
      10
    );
    expect(pluginByName[0]?.key).toBe("Serum 2");
    expect(pluginByName[0]?.subtitle).toContain("Xfer Records");

    const pluginByMfg = await searchProject(projectId, "Xfer", ["plugin"], 10);
    expect(pluginByMfg[0]?.key).toBe("Serum 2");

    const sampleHits = await searchProject(
      projectId,
      "linndrum",
      ["sample"],
      10
    );
    expect(sampleHits[0]?.title).toBe("linndrum_snare_04.wav");
    expect(sampleHits[0]?.key).toBe("/Samples/Drums/linndrum_snare_04.wav");
    expect(sampleHits[0]?.missing).toBe(true);
  });

  it("orders multi-type results in canonical priority (collection > track > studio) and allows single-type expansion past 8", async () => {
    const combined = await searchProject(
      projectId,
      "Low Tide",
      ALL_SEARCH_TYPES,
      20
    );
    const firstCollection = combined.findIndex((r) => r.type === "collection");
    const firstTrack = combined.findIndex((r) => r.type === "track");
    expect(firstCollection).toBeGreaterThanOrEqual(0);
    expect(firstTrack).toBeGreaterThan(firstCollection);

    expect(
      (await searchProject(projectId, "Bounce Take", ["session"], 50)).length
    ).toBe(10);
    expect(
      (
        await searchProject(projectId, "Other Project Track", ["track"], 20)
      ).some((r) => r.title === "Other Project Track")
    ).toBe(false);
  });

  it("resolves own and collection-inherited artwork on search results", async () => {
    const own = (
      await searchProject(projectId, "Own Image Track", ["track"], 20)
    ).find((r) => r.id === ownImageTrackId);
    expect(own?.image).toMatchObject({
      assetPath: "images/track-cover.png",
      accentHue: 30,
    });

    const inherited = (
      await searchProject(projectId, "Inherited Image Track", ["track"], 20)
    ).find((r) => r.id === inheritedImageTrackId);
    expect(inherited?.image).toMatchObject({
      assetPath: "images/collection-cover.png",
      accentHue: 210,
    });

    const none = (
      await searchProject(projectId, "Low Tide", ["track"], 20)
    ).find((r) => r.title === "Low Tide");
    expect(none?.image).toBeNull();
  });
});

describe("multi-field table ?q= filtering", () => {
  it("matches tracks by artist/ISRC/notes, collections by UPC/notes, and sessions by filepath/DAW", async () => {
    const trackPage = await getTracksPage(projectId, {
      page: 1,
      pageSize: 20,
      q: "Klara Moon",
      relation: undefined,
    });
    expect(trackPage.rows.some((t) => t.id === artistTrackId)).toBe(true);

    const collectionPage = await getCollectionsPage(projectId, {
      page: 1,
      pageSize: 20,
      q: "190295847123",
    });
    expect(collectionPage.rows.some((c) => c.title === "Reference EP")).toBe(
      true
    );

    const sessionPage = await getSessionsPage(projectId, {
      page: 1,
      pageSize: 20,
      q: "canopy_synth_jam",
    });
    expect(sessionPage.rows.some((s) => s.id === studioSessionId)).toBe(true);
  });
});

describe("archived results", () => {
  const QUERY = "Quokka Chorus";
  let liveTrackId: number;
  let archivedTrackId: number;
  let liveSessionId: number;
  let archivedSessionId: number;
  let orphanSessionId: number;

  beforeAll(async () => {
    // The archived rows match the query better than the live ones, so only
    // the archive flag can be what puts them last.
    const [live, archived] = await db
      .insert(tracks)
      .values([
        {
          title: "Quokka Chorus Demo Take Two",
          artists: [],
          projectId,
          priorityId,
        },
        {
          title: "Quokka Chorus",
          artists: [],
          projectId,
          priorityId,
          archivedAt: new Date(),
        },
      ])
      .returning({ id: tracks.id });
    liveTrackId = live!.id;
    archivedTrackId = archived!.id;

    const sessionRows = await db
      .insert(sessions)
      .values([
        {
          name: "Quokka Chorus Live Session Extra",
          daw: "ableton",
          projectId,
          priorityId,
          trackId: liveTrackId,
        },
        {
          name: "Quokka Chorus",
          daw: "ableton",
          projectId,
          priorityId,
          trackId: archivedTrackId,
        },
        {
          name: "Quokka Chorus Loose Session Extra",
          daw: "ableton",
          projectId,
          priorityId,
        },
      ])
      .returning({ id: sessions.id });
    liveSessionId = sessionRows[0]!.id;
    archivedSessionId = sessionRows[1]!.id;
    orphanSessionId = sessionRows[2]!.id;

    await db.insert(comments).values([
      {
        targetType: "track",
        targetId: archivedTrackId,
        content: "quokka-comment-marker",
        projectId,
      },
      {
        targetType: "track",
        targetId: liveTrackId,
        content: "quokka-comment-marker",
        projectId,
      },
    ]);
  });

  it("flags archived tracks/sessions/comments and ranks live results before higher-scoring archived ones even within limit=1", async () => {
    const results = await searchProject(
      projectId,
      QUERY,
      ["collection", "track", "session", "asset"],
      50
    );
    const flag = (type: string, id: number) =>
      results.find((r) => r.type === type && r.id === id)?.archived;

    expect(flag("track", archivedTrackId)).toBe(true);
    expect(flag("session", archivedSessionId)).toBe(true);
    expect(flag("track", liveTrackId)).toBe(false);
    expect(flag("session", liveSessionId)).toBe(false);
    expect(flag("session", orphanSessionId)).toBe(false);

    const firstArchived = results.findIndex((r) => r.archived);
    expect(firstArchived).toBeGreaterThan(0);
    expect(results.slice(firstArchived).every((r) => r.archived)).toBe(true);

    const limited = await searchTracks(projectId, QUERY, 1);
    expect(limited.map((r) => r.id)).toEqual([liveTrackId]);

    const commentResults = await searchComments(
      projectId,
      "quokka-comment-marker"
    );
    expect(
      commentResults.find(
        (r) => r.type === "comment" && r.parentId === archivedTrackId
      )?.archived
    ).toBe(true);
    expect(
      commentResults.find(
        (r) => r.type === "comment" && r.parentId === liveTrackId
      )?.archived
    ).toBe(false);
  });
});

describe("SQL-side limiting and transaction-local similarity threshold", () => {
  it("applies LIMIT in SQL and leaves the pooled connection's pg_trgm threshold at the server default", async () => {
    const querySpy = spyOn(pg.Client.prototype, "query");
    querySpy.mockClear();

    const results = await searchTracks(projectId, BULK_MATCH_TITLE, 8);
    expect(results.length).toBe(8);
    expect(results.every((r) => r.title.startsWith(BULK_MATCH_TITLE))).toBe(
      true
    );

    const trackCall = querySpy.mock.calls.findIndex((call) =>
      /from "tracks"/i.test(sqlTextOf(call))
    );
    expect(trackCall).toBeGreaterThanOrEqual(0);
    const result = (await querySpy.mock.results[trackCall]!.value) as {
      rows: unknown[];
    };
    expect(result.rows.length).toBeLessThanOrEqual(16);
    querySpy.mockRestore();

    const shown = await db.execute<{ pg_trgm_similarity_threshold: string }>(
      sql`show pg_trgm.similarity_threshold`
    );
    expect(Number(Object.values(shown.rows[0]!)[0])).toBe(0.3);
  });
});

describe("bounded parallel searchProject and linked lyrics optimization", () => {
  /** Tracks concurrent active transactions checked out during `fn`. */
  async function measureTransactionConcurrency<T>(
    fn: () => Promise<T>
  ): Promise<{
    result: T;
    peakActiveClients: number;
    setConfigCalls: number;
  }> {
    const activeClients = new Set<pg.Client>();
    let peakActiveClients = 0;
    let setConfigCalls = 0;
    const origQuery = pg.Client.prototype.query as (
      this: pg.Client,
      ...args: unknown[]
    ) => unknown;

    const spy = spyOn(pg.Client.prototype, "query" as never).mockImplementation(
      function (this: pg.Client, ...args: unknown[]) {
        const text = sqlTextOf(args);
        if (/^\s*begin\b/i.test(text)) {
          activeClients.add(this);
          peakActiveClients = Math.max(peakActiveClients, activeClients.size);
        }
        if (/set_config\('pg_trgm\.similarity_threshold'/i.test(text)) {
          setConfigCalls++;
        }
        const ret = origQuery.apply(this, args);
        if (/^\s*(commit|rollback)\b/i.test(text)) {
          if (ret && typeof (ret as Promise<unknown>).finally === "function") {
            return (ret as Promise<unknown>).finally(() => {
              activeClients.delete(this);
            });
          }
          activeClients.delete(this);
        }
        return ret;
      } as never
    );

    try {
      const result = await fn();
      return { result, peakActiveClients, setConfigCalls };
    } finally {
      spy.mockRestore();
    }
  }

  it("dispatches independent searchers concurrently up to the worker bound and matches serial output", async () => {
    const serial = await searchProject(
      projectId,
      "Low Tide",
      ALL_SEARCH_TYPES,
      20,
      1
    );

    const parallel = await measureTransactionConcurrency(() =>
      searchProject(projectId, "Low Tide", ALL_SEARCH_TYPES, 20)
    );

    expect(parallel.peakActiveClients).toBeGreaterThan(1);
    expect(parallel.peakActiveClients).toBeLessThanOrEqual(
      SEARCH_WORKER_CONCURRENCY
    );
    expect(parallel.setConfigCalls).toBe(SEARCH_WORKER_CONCURRENCY);

    const normalize = (rows: typeof serial) =>
      rows.map((r) => ({
        type: r.type,
        id: r.id,
        key: r.key,
        title: r.title,
        subtitle: r.subtitle,
        matchedField: r.matchedField,
        snippet: r.snippet,
        archived: r.archived,
      }));
    expect(normalize(parallel.result)).toEqual(normalize(serial));

    // Custom concurrency bound is respected and oversized requests are clamped.
    const capped = await measureTransactionConcurrency(() =>
      searchProject(projectId, "Low Tide", ALL_SEARCH_TYPES, 20, 2)
    );
    expect(capped.peakActiveClients).toBeGreaterThan(1);
    expect(capped.peakActiveClients).toBeLessThanOrEqual(2);
    expect(capped.setConfigCalls).toBe(2);

    const clamped = await measureTransactionConcurrency(() =>
      searchProject(projectId, "Low Tide", ALL_SEARCH_TYPES, 20, 99)
    );
    expect(clamped.peakActiveClients).toBeLessThanOrEqual(
      SEARCH_WORKER_CONCURRENCY
    );

    // Single-type search checks out only one worker transaction.
    const singleType = await measureTransactionConcurrency(() =>
      searchProject(projectId, "Low Tide", ["track"], 20)
    );
    expect(singleType.peakActiveClients).toBe(1);
    expect(singleType.setConfigCalls).toBe(1);

    // Pooled connections keep the server default pg_trgm threshold.
    const shown = await db.execute<{ pg_trgm_similarity_threshold: string }>(
      sql`show pg_trgm.similarity_threshold`
    );
    expect(Number(Object.values(shown.rows[0]!)[0])).toBe(0.3);
  });

  it("excludes direct matches in SQL, caps linked-note scans by updatedAt DESC, and hydrates via batched LEFT JOIN LATERAL", async () => {
    const unique = `lyrics-opt-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const [tempProject] = await db
      .insert(projects)
      .values({ name: `Lyrics Opt ${unique}` })
      .returning({ id: projects.id });
    const tempProjectId = tempProject!.id;

    try {
      const tempPriorityId = await seedScale(tempProjectId);
      const token = "celestialquartz";
      const baseTime = Date.now() - 1000 * 60 * 60 * 24 * 10;

      // 1 direct-match track (title matches token) that also has a linked note.
      const [directTrack] = await db
        .insert(tracks)
        .values({
          title: `Direct ${token}`,
          artists: [],
          projectId: tempProjectId,
          priorityId: tempPriorityId,
          updatedAt: new Date(baseTime + 100_000_000),
        })
        .returning({ id: tracks.id });

      // Old matching tracks outside the LINKED_LYRICS_SCAN_LIMIT window.
      const oldTracks = await db
        .insert(tracks)
        .values(
          Array.from({ length: 5 }, (_, i) => ({
            title: `Old Lyric Track ${i}`,
            artists: [] as string[],
            projectId: tempProjectId,
            priorityId: tempPriorityId,
            updatedAt: new Date(baseTime + i * 1000),
          }))
        )
        .returning({ id: tracks.id });

      // Filler tracks with newer updatedAt than oldTracks.
      const fillerCount = LINKED_LYRICS_SCAN_LIMIT - 2;
      const fillerTracks = await db
        .insert(tracks)
        .values(
          Array.from({ length: fillerCount }, (_, i) => ({
            title: `Filler Track ${i}`,
            artists: [] as string[],
            projectId: tempProjectId,
            priorityId: tempPriorityId,
            updatedAt: new Date(baseTime + 1_000_000 + i * 1000),
          }))
        )
        .returning({ id: tracks.id });

      // 2 newest matching tracks inside the scan window.
      const [recentA, recentB] = await db
        .insert(tracks)
        .values([
          {
            title: "Recent Lyric Alpha",
            artists: ["Nova"],
            projectId: tempProjectId,
            priorityId: tempPriorityId,
            updatedAt: new Date(baseTime + 50_000_000),
          },
          {
            title: "Recent Lyric Beta",
            artists: [],
            projectId: tempProjectId,
            priorityId: tempPriorityId,
            updatedAt: new Date(baseTime + 50_001_000),
          },
        ])
        .returning({ id: tracks.id });

      // Attach collection + main session to recentA to verify LATERAL hydration.
      const [col] = await db
        .insert(collections)
        .values({
          title: "Quartz EP",
          projectId: tempProjectId,
          priorityId: tempPriorityId,
        })
        .returning({ id: collections.id });
      await db.insert(collectionTracks).values({
        collectionId: col!.id,
        trackId: recentA!.id,
      });
      await db.insert(sessions).values({
        name: "Quartz Main Session",
        daw: "ableton",
        tempo: "118",
        rootNote: "D",
        scale: "Major",
        main: true,
        trackId: recentA!.id,
        projectId: tempProjectId,
        priorityId: tempPriorityId,
      });

      const scope = scopeFor(authorUserId, tempProjectId);
      const makeNoteRow = (trackId: number, preview: string) => {
        const { dataKey, envelope } = newEnvelope(notesMasterKeys, scope);
        return {
          authorId: authorUserId,
          trackId,
          keyScope: envelope.keyScope,
          keyVersion: envelope.keyVersion,
          wrappedKey: envelope.wrappedKey,
          summary: sealJson(dataKey, { title: "Verse", preview }),
          body: sealJson(dataKey, [
            { type: "paragraph", content: [{ type: "text", text: preview }] },
          ]),
        };
      };

      await db
        .insert(notes)
        .values([
          makeNoteRow(directTrack!.id, `direct note with ${token}`),
          ...oldTracks.map((t) => makeNoteRow(t.id, `old lyrics ${token}`)),
          ...fillerTracks.map((t) =>
            makeNoteRow(t.id, "ordinary chorus lines")
          ),
          makeNoteRow(recentA!.id, `shimmering ${token} skyline`),
          makeNoteRow(recentB!.id, `echoes of ${token} midnight`),
        ]);

      const querySpy = spyOn(pg.Client.prototype, "query");
      querySpy.mockClear();

      const hits = await searchTracks(tempProjectId, token, 20);

      const calls = querySpy.mock.calls.map((call, idx) => ({
        sql: sqlTextOf(call),
        resultPromise: querySpy.mock.results[idx]?.value as Promise<{
          rows: unknown[];
        }>,
      }));
      querySpy.mockRestore();

      const noteScan = calls.find((c) => /from "notes"/i.test(c.sql));
      expect(noteScan).toBeDefined();
      expect(noteScan!.sql).toMatch(/"tracks"\."id" not in/i);
      expect(noteScan!.sql).toMatch(/order by "tracks"\."updated_at" desc/i);
      expect(noteScan!.sql).toMatch(/\blimit\b/i);
      const noteScanResult = await noteScan!.resultPromise;
      expect(noteScanResult.rows.length).toBeLessThanOrEqual(
        LINKED_LYRICS_SCAN_LIMIT
      );

      const lateralHydrations = calls.filter(
        (c) => /left join lateral/i.test(c.sql) && /from "tracks"/i.test(c.sql)
      );
      expect(lateralHydrations.length).toBe(1);

      expect(hits.map((h) => h.id)).toContain(directTrack!.id);
      expect(hits.filter((h) => h.id === directTrack!.id).length).toBe(1);

      const hitA = hits.find((h) => h.id === recentA!.id);
      const hitB = hits.find((h) => h.id === recentB!.id);
      expect(hitA?.matchedField).toBe("lyrics");
      expect(hitA?.parentTitle).toBe("Quartz EP");
      expect(hitA?.bpm).toBe("118");
      expect(hitA?.musicalKey).toBe("D Major");
      expect(hitB?.matchedField).toBe("lyrics");

      const oldIds = new Set(oldTracks.map((t) => t.id));
      expect(hits.some((h) => oldIds.has(h.id))).toBe(false);
    } finally {
      await db.delete(projects).where(eq(projects.id, tempProjectId));
    }
  });
});
