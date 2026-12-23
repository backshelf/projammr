import { eq } from "drizzle-orm";
import pg from "pg";
import { db } from "../src/db/index.js";
import {
  ALL_SEARCH_TYPES,
  SEARCH_WORKER_CONCURRENCY,
  searchProject,
} from "../src/db/queries/search.js";
import { assets } from "../src/db/schema/assets.js";
import { users } from "../src/db/schema/auth.js";
import { collections, collectionTracks } from "../src/db/schema/collections.js";
import { comments } from "../src/db/schema/comments.js";
import { machines } from "../src/db/schema/machines.js";
import { notes } from "../src/db/schema/notes.js";
import { projects } from "../src/db/schema/projects.js";
import {
  branches,
  commits,
  repoMachines,
  repos,
} from "../src/db/schema/repos.js";
import { saves } from "../src/db/schema/saves.js";
import { sessionSamples } from "../src/db/schema/session-samples.js";
import { sessions } from "../src/db/schema/sessions.js";
import { tracks } from "../src/db/schema/tracks.js";
import { notesMasterKeys } from "../src/lib/env.js";
import { newEnvelope, scopeFor, sealJson } from "../src/lib/notes-crypto.js";
import { seedScale } from "../src/test/priority.js";

const ITERATIONS = 10;
const TRACK_COUNT = 240;
const SESSION_COUNT = 160;
const COMMENT_COUNT = 200;
const ASSET_COUNT = 120;
const QUERY = "horizon";

function sqlTextOf(call: unknown[]): string {
  const [first] = call;
  if (typeof first === "string") return first;
  if (first != null && typeof first === "object" && "text" in first) {
    return String((first as { text: unknown }).text);
  }
  return "";
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1]! + sorted[mid]!) / 2
    : sorted[mid]!;
}

async function runMeasured(
  projectId: number,
  concurrency: number
): Promise<{
  medianMs: number;
  meanMs: number;
  peakActiveClients: number;
  resultKeys: string[];
}> {
  // Warm up query plans and shared buffers.
  const warmup = await searchProject(
    projectId,
    QUERY,
    ALL_SEARCH_TYPES,
    20,
    concurrency
  );
  const resultKeys = warmup.map((r) => `${r.type}:${r.id}:${r.key ?? ""}`);

  const times: number[] = [];
  for (let i = 0; i < ITERATIONS; i++) {
    const t0 = performance.now();
    await searchProject(projectId, QUERY, ALL_SEARCH_TYPES, 20, concurrency);
    times.push(performance.now() - t0);
  }

  // Measure peak concurrent active transactions in a separate instrumented pass.
  const origQuery = pg.Client.prototype.query as (
    this: pg.Client,
    ...args: unknown[]
  ) => unknown;
  const activeClients = new Set<pg.Client>();
  let peakActiveClients = 0;

  pg.Client.prototype.query = function (this: pg.Client, ...args: unknown[]) {
    const text = sqlTextOf(args);
    if (/^\s*begin\b/i.test(text)) {
      activeClients.add(this);
      peakActiveClients = Math.max(peakActiveClients, activeClients.size);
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
  } as typeof pg.Client.prototype.query;

  try {
    await searchProject(projectId, QUERY, ALL_SEARCH_TYPES, 20, concurrency);
  } finally {
    pg.Client.prototype.query = origQuery as typeof pg.Client.prototype.query;
  }

  const meanMs = times.reduce((sum, v) => sum + v, 0) / times.length;
  return {
    medianMs: median(times),
    meanMs,
    peakActiveClients,
    resultKeys,
  };
}

async function main() {
  const unique = `bench-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const [author] = await db
    .insert(users)
    .values({
      id: `bench-user-${unique}`,
      name: "Bench User",
      email: `bench-${unique}@example.com`,
      emailVerified: true,
    })
    .returning({ id: users.id });
  const authorId = author!.id;

  const [project] = await db
    .insert(projects)
    .values({ name: `Search Benchmark ${unique}` })
    .returning({ id: projects.id });
  const projectId = project!.id;

  try {
    const priorityId = await seedScale(projectId);

    const insertedCollections = await db
      .insert(collections)
      .values(
        Array.from({ length: 20 }, (_, i) => ({
          title: i % 5 === 0 ? `Horizon Collection ${i}` : `Anthology ${i}`,
          projectId,
          priorityId,
        }))
      )
      .returning({ id: collections.id });

    const insertedTracks = await db
      .insert(tracks)
      .values(
        Array.from({ length: TRACK_COUNT }, (_, i) => ({
          title: i % 15 === 0 ? `Horizon Track ${i}` : `Sketch Idea ${i}`,
          artists: i % 10 === 0 ? ["Horizon Collective"] : ["Studio Artist"],
          projectId,
          priorityId,
        }))
      )
      .returning({ id: tracks.id });

    await db.insert(collectionTracks).values(
      insertedTracks.slice(0, 60).map((t, i) => ({
        collectionId: insertedCollections[i % insertedCollections.length]!.id,
        trackId: t.id,
      }))
    );

    const scope = scopeFor(authorId, projectId);
    await db.insert(notes).values(
      insertedTracks.map((t, i) => {
        const { dataKey, envelope } = newEnvelope(notesMasterKeys, scope);
        return {
          authorId,
          trackId: t.id,
          keyScope: envelope.keyScope,
          keyVersion: envelope.keyVersion,
          wrappedKey: envelope.wrappedKey,
          summary: sealJson(dataKey, {
            title: `Note ${i}`,
            preview:
              i % 12 === 0
                ? `chorus lines over the ${QUERY} skyline`
                : `verse draft number ${i} with synth pads`,
          }),
          body: sealJson(dataKey, []),
        };
      })
    );

    const [machine] = await db
      .insert(machines)
      .values({
        id: `bench-machine-${unique}`,
        userId: authorId,
        name: "Bench Studio",
        platform: "macos",
        appVersion: "1.0.0",
        lastSeenAt: new Date(),
      })
      .returning({ id: machines.id });

    const [repo] = await db
      .insert(repos)
      .values({
        projectId,
        name: "Horizon Sessions Repo",
        createdBy: authorId,
      })
      .returning({ id: repos.id });

    await db.insert(repoMachines).values({
      repoId: repo!.id,
      machineId: machine!.id,
      localPath: "/Users/bench/Music/Horizon",
    });

    const insertedSessions = await db
      .insert(sessions)
      .values(
        Array.from({ length: SESSION_COUNT }, (_, i) => ({
          name: i % 10 === 0 ? `Horizon Session ${i}` : `Mix Session ${i}`,
          daw: "ableton",
          dawName: "Ableton Live",
          tempo: "120",
          rootNote: "C",
          scale: "Minor",
          main: i % 4 === 0,
          trackId: insertedTracks[i % insertedTracks.length]!.id,
          repoId: repo!.id,
          projectId,
          priorityId,
          structure: {
            tracks: Array.from({ length: 8 }, (_, t) => ({
              kind: "midi" as const,
              name: `Track ${t}`,
              devices: [
                "Serum 2",
                "Pro-Q 4",
                "Valhalla VintageVerb",
                i % 10 === 0 ? "Horizon Synth" : "Echo",
              ],
            })),
            plugins: {
              "Horizon Synth": { host: "vst3", manufacturer: "Horizon Audio" },
              "Serum 2": { host: "vst3", manufacturer: "Xfer Records" },
            },
          },
        }))
      )
      .returning({ id: sessions.id });

    const firstSessionId = insertedSessions[0]!.id;
    const [save] = await db
      .insert(saves)
      .values({
        sessionId: firstSessionId,
        projectId,
        fileUpdatedAt: new Date(),
        source: "dit",
      })
      .returning({ id: saves.id });
    const [branch] = await db
      .insert(branches)
      .values({ sessionId: firstSessionId, name: "main" })
      .returning({ id: branches.id });

    await db.insert(commits).values(
      Array.from({ length: 40 }, (_, i) => ({
        repoId: repo!.id,
        sessionId: firstSessionId,
        branchId: branch!.id,
        hash: `bench-hash-${unique}-${i}`,
        saveId: save!.id,
        message: i % 5 === 0 ? `polished ${QUERY} chorus` : `mix tweak ${i}`,
        authorId,
        machineName: "Bench Studio",
        kind: "user" as const,
        committedAt: new Date(),
      }))
    );

    await db.insert(sessionSamples).values(
      insertedSessions.slice(0, 60).map((s, i) => ({
        sessionId: s.id,
        projectId,
        path:
          i % 6 === 0
            ? `/Samples/Horizon/kick_${i}.wav`
            : `/Samples/Drums/snare_${i}.wav`,
        kind: "outside" as const,
        status: "present" as const,
        position: 0,
      }))
    );

    await db.insert(comments).values(
      Array.from({ length: COMMENT_COUNT }, (_, i) => ({
        targetType: "track" as const,
        targetId: insertedTracks[i % insertedTracks.length]!.id,
        projectId,
        content:
          i % 10 === 0
            ? `check the ${QUERY} stereo width here`
            : `general arrangement comment ${i}`,
      }))
    );

    await db.insert(assets).values(
      Array.from({ length: ASSET_COUNT }, (_, i) => ({
        name: i % 10 === 0 ? `horizon-bounce-${i}.wav` : `stem-${i}.wav`,
        type: "audio/wav",
        size: 1,
        assetPath: `assets/bench-${unique}-${i}.wav`,
        projectId,
      }))
    );

    const serial = await runMeasured(projectId, 1);
    const parallel = await runMeasured(projectId, SEARCH_WORKER_CONCURRENCY);

    const identical =
      serial.resultKeys.length === parallel.resultKeys.length &&
      serial.resultKeys.every((k, idx) => k === parallel.resultKeys[idx]);
    const reductionPct =
      ((serial.medianMs - parallel.medianMs) / serial.medianMs) * 100;

    console.log(
      JSON.stringify(
        {
          query: QUERY,
          iterations: ITERATIONS,
          seeded: {
            tracks: TRACK_COUNT,
            linkedNotes: TRACK_COUNT,
            sessions: SESSION_COUNT,
            comments: COMMENT_COUNT,
            assets: ASSET_COUNT,
          },
          serial: {
            concurrency: 1,
            medianMs: Number(serial.medianMs.toFixed(2)),
            meanMs: Number(serial.meanMs.toFixed(2)),
            peakActiveClients: serial.peakActiveClients,
          },
          parallel: {
            concurrency: SEARCH_WORKER_CONCURRENCY,
            medianMs: Number(parallel.medianMs.toFixed(2)),
            meanMs: Number(parallel.meanMs.toFixed(2)),
            peakActiveClients: parallel.peakActiveClients,
          },
          latencyReductionPct: Number(reductionPct.toFixed(1)),
          identicalResults: identical,
        },
        null,
        2
      )
    );
  } finally {
    await db.delete(comments).where(eq(comments.projectId, projectId));
    await db.delete(notes).where(eq(notes.authorId, authorId));
    await db.delete(projects).where(eq(projects.id, projectId));
    await db.delete(users).where(eq(users.id, authorId));
  }
}

await main();
process.exit(0);
