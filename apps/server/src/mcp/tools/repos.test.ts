import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { rm } from "node:fs/promises";
import { and, eq } from "drizzle-orm";
import { db } from "../../db/index.js";
import { commits } from "../../db/schema/repos.js";
import { saves } from "../../db/schema/saves.js";
import { clearDeepDiffCache } from "../../lib/save-diff.js";
import { objectKey, storedFilePath } from "../../lib/storage.js";
import {
  adoptNewSet,
  commitPayload,
  hashOf,
  objectsOf,
  pushCommits,
  pushSaves,
  pushSegments,
  savePayload,
  trackSeeds,
} from "../../test/dit-history.js";
import {
  acceptRecord,
  objectRecord,
  removeObjects,
} from "../../test/dit-objects.js";
import { setupSuite } from "../../test/fixtures.js";
import {
  callTool,
  ensureMcpServerListening,
  mintMcpToken,
} from "../../test/mcp.js";

const suite = setupSuite("MCP repo tools");
const { owner, outsider } = suite;
const { seedObjects, removeSeeded } = trackSeeds();

afterAll(removeSeeded);

const T0 = Date.UTC(2026, 5, 1);
const MINUTE = 60_000;

type ToolResult = {
  result: {
    isError?: boolean;
    content: { text: string }[];
    structuredContent: unknown;
  };
};

const contentOf = <T>(body: unknown) =>
  (body as ToolResult).result.structuredContent as T;

async function saveOf(sessionId: number, hash: string) {
  const [row] = await db
    .select({ id: saves.id })
    .from(saves)
    .where(and(eq(saves.sessionId, sessionId), eq(saves.hash, hash)));
  return row;
}

/** A set with two commits on `main` and one on `side`, returning the repo, session and the first commit's id. */
async function seedHistory(label: string) {
  const set = await adoptNewSet(suite, label);
  const first = savePayload(`${label}-1`, T0);
  const second = savePayload(`${label}-2`, T0 + MINUTE, {
    meta: {
      tempo: "128",
      timeSignature: "4/4",
      rootNote: null,
      scale: null,
      tracksCount: 3,
      scenesCount: 1,
      dawVersion: "12.1",
      structure: null,
      samplePaths: ["a.wav"],
    },
  });
  const other = savePayload(`${label}-3`, T0 + 2 * MINUTE);
  await seedObjects(set.repoId, owner.userId, [
    ...objectsOf(first),
    ...objectsOf(second),
    ...objectsOf(other),
  ]);
  await pushSaves(suite, set, "main", [first, second]);
  await pushSaves(suite, set, "side", [other]);
  const c1 = commitPayload(`${label}-c1`, null, [first]);
  const c2 = commitPayload(`${label}-c2`, c1.hash, [second]);
  await pushCommits(suite, set, "main", [c1, c2]);
  await pushCommits(suite, set, "side", [
    commitPayload(`${label}-c3`, null, [other]),
  ]);
  const [row] = await db
    .select({ id: commits.id })
    .from(commits)
    .where(eq(commits.hash, c1.hash));
  return { set, c1, c2, firstCommitId: row!.id, second };
}

describe("repo tools over /api/mcp", () => {
  beforeAll(ensureMcpServerListening);

  it("list_repos omits sets by default (carrying setCount) and includes sets when includeSets is true", async () => {
    suite.requireProject();
    const { set } = await seedHistory("List repos");
    const token = await mintMcpToken(owner, ["read"]);

    const lean = await callTool(token, "list_repos", {
      projectId: suite.projectId,
    });
    const leanRepo = contentOf<{
      repos: { id: number; setCount: number; sets?: unknown[] }[];
    }>(lean.body).repos.find((r) => r.id === set.repoId);
    expect(leanRepo?.setCount).toBe(1);
    expect(leanRepo).not.toHaveProperty("sets");

    const full = await callTool(token, "list_repos", {
      projectId: suite.projectId,
      includeSets: true,
    });
    const fullRepo = contentOf<{
      repos: { id: number; setCount: number; sets?: unknown[] }[];
    }>(full.body).repos.find((r) => r.id === set.repoId);
    expect(fullRepo?.setCount).toBe(1);
    expect(fullRepo?.sets).toMatchObject([
      {
        ditSetId: set.ditSetId,
        sessionId: set.sessionId,
        sessionName: "List repos",
        branches: [
          { name: "main", tip: { message: expect.any(String) } },
          { name: "side", tip: { message: expect.any(String) } },
        ],
      },
    ]);
  });

  it("list_commits answers a session's commits newest first with their saves", async () => {
    suite.requireProject();
    const { set, c1, c2 } = await seedHistory("List commits");
    const token = await mintMcpToken(owner, ["read"]);
    const { body } = await callTool(token, "list_commits", {
      sessionId: set.sessionId,
    });
    const { commits: listed } = contentOf<{
      commits: { hash: string; saves: unknown[] }[];
    }>(body);
    expect(listed.map((c) => c.hash)).toContain(c1.hash);
    expect(listed[0]!.hash).not.toBe(c1.hash);
    expect(listed.find((c) => c.hash === c2.hash)!.saves).toHaveLength(1);
  });

  it("list_commits and get_commit carry each commit's timeInSet", async () => {
    suite.requireProject();
    const { set, c1, c2 } = await seedHistory("Time in set");
    await pushSegments(suite, set, [
      {
        branch: "main",
        machineName: "studio",
        startedAt: T0 - 2 * MINUTE,
        endedAt: T0 + 30_000,
        source: "script",
      },
    ]);
    const token = await mintMcpToken(owner, ["read"]);
    const listed = await callTool(token, "list_commits", {
      sessionId: set.sessionId,
    });
    const { commits: rows } = contentOf<{
      commits: { id: number; hash: string; timeInSet: number | null }[];
    }>(listed.body);
    expect(rows.find((c) => c.hash === c1.hash)!.timeInSet).toBe(120);
    const second = rows.find((c) => c.hash === c2.hash)!;
    expect(second.timeInSet).toBe(30);

    const { body } = await callTool(token, "get_commit", { id: second.id });
    expect(contentOf<{ timeInSet: number | null }>(body).timeInSet).toBe(30);

    const session = await callTool(token, "get_session", {
      id: set.sessionId,
    });
    expect(
      contentOf<{ history: { timeInSet: number } }>(session.body).history
        .timeInSet
    ).toBe(150);
  });

  it("list_commits keeps one branch's commits and answers none for an unknown branch", async () => {
    suite.requireProject();
    const { set, c1, c2 } = await seedHistory("Branch filter");
    const token = await mintMcpToken(owner, ["read"]);
    const hashesOn = async (branch: string) => {
      const { body } = await callTool(token, "list_commits", {
        sessionId: set.sessionId,
        branch,
      });
      return contentOf<{ commits: { hash: string }[] }>(body).commits.map(
        (c) => c.hash
      );
    };
    expect(await hashesOn("main")).toEqual([c2.hash, c1.hash]);
    expect(await hashesOn("side")).toHaveLength(1);
    expect(await hashesOn("nope")).toEqual([]);
  });

  it("list_commits keeps the commits after `since`", async () => {
    suite.requireProject();
    const { set, c2 } = await seedHistory("Since filter");
    const token = await mintMcpToken(owner, ["read"]);
    const hashesSince = async (since: string) => {
      const { body } = await callTool(token, "list_commits", {
        sessionId: set.sessionId,
        since,
      });
      return contentOf<{ commits: { hash: string }[] }>(body).commits.map(
        (c) => c.hash
      );
    };
    // c1 is committed at T0 + 1, c2 at T0 + MINUTE + 1, the side commit later still.
    const afterFirst = new Date(T0 + 1).toISOString();
    const hashes = await hashesSince(afterFirst);
    expect(hashes).toHaveLength(2);
    expect(hashes).toContain(c2.hash);
    expect(await hashesSince(new Date(T0 + 10 * MINUTE).toISOString())).toEqual(
      []
    );
  });

  it("diff_commits compares two states across branches and refuses a state of another session", async () => {
    suite.requireProject();
    const meta = (tempo: string, samplePaths: string[]) => ({
      tempo,
      timeSignature: "4/4",
      rootNote: null,
      scale: null,
      tracksCount: 1,
      scenesCount: 0,
      dawVersion: null,
      structure: null,
      samplePaths,
    });
    const set = await adoptNewSet(suite, "Diff tool");
    const a = savePayload("diff-a", T0, { meta: meta("120", []) });
    const b = savePayload("diff-b", T0 + MINUTE, {
      meta: meta("128", ["kick.wav"]),
    });
    await seedObjects(set.repoId, owner.userId, [a, b].flatMap(objectsOf));
    await pushSaves(suite, set, "main", [a]);
    await pushSaves(suite, set, "idea", [b]);
    const ca = commitPayload("diff-ca", null, [a]);
    await pushCommits(suite, set, "main", [ca]);
    const [commitA] = await db
      .select({ id: commits.id })
      .from(commits)
      .where(eq(commits.hash, ca.hash));
    const saveB = await saveOf(set.sessionId, b.hash);
    const otherSet = await adoptNewSet(suite, "Diff tool other");
    await pushSaves(suite, otherSet, "main", [
      savePayload("diff-foreign", T0, { meta: meta("90", []) }),
    ]);
    const foreignSave = await saveOf(
      otherSet.sessionId,
      hashOf("save-diff-foreign")
    );

    const token = await mintMcpToken(owner, ["read"]);
    const { body } = await callTool(token, "diff_commits", {
      sessionId: set.sessionId,
      from: `commit:${commitA!.id}`,
      to: `save:${saveB!.id}`,
    });
    const diff = contentOf<{
      from: number;
      to: number;
      changed: boolean;
      chips: { label: string }[];
      samples: { added: string[] };
    }>(body);
    expect(diff.to).toBe(saveB!.id);
    expect(diff.changed).toBe(true);
    expect(diff.chips.map((chip) => chip.label)).toContain("tempo 120 → 128");
    expect(diff.samples.added).toEqual(["kick.wav"]);
    expect(diff).not.toHaveProperty("deep");

    // Passing deep: true on an un-stored save attaches pruned status cleanly.
    const prunedDeep = await callTool(token, "diff_commits", {
      sessionId: set.sessionId,
      from: `commit:${commitA!.id}`,
      to: `save:${saveB!.id}`,
      deep: true,
    });
    expect(
      contentOf<{
        deep?: {
          status: string;
          fromSaveId: number;
          toSaveId: number;
          reason?: string;
          diff: unknown;
        };
      }>(prunedDeep.body).deep
    ).toEqual({
      status: "pruned",
      fromSaveId: expect.any(Number),
      toSaveId: saveB!.id,
      reason: expect.any(String),
      diff: null,
    });

    const refused = await callTool(token, "diff_commits", {
      sessionId: set.sessionId,
      from: `commit:${commitA!.id}`,
      to: `save:${foreignSave!.id}`,
    });
    expect((refused.body as ToolResult).result.isError).toBe(true);
  });

  it("diff_commits with deep: true attaches structured DeepDiff without reading Blob leaves", async () => {
    suite.requireProject();
    clearDeepDiffCache();
    const enc = new TextEncoder();
    const encodeU32 = (value: number) => {
      const buf = new Uint8Array(4);
      new DataView(buf.buffer).setUint32(0, value, true);
      return buf;
    };
    const encodeOptStr = (value?: string) => {
      if (value === undefined) return Uint8Array.of(0);
      const bytes = enc.encode(value);
      return Buffer.concat([
        Uint8Array.of(1),
        encodeU32(bytes.byteLength),
        bytes,
      ]);
    };
    const encodeTree = (
      parts: {
        kind: 0 | 1 | 2;
        tag?: string;
        id?: string;
        leaves: { kind: 0 | 1; tag?: string; hash: string }[];
      }[]
    ) =>
      Buffer.concat([
        Uint8Array.of(1),
        encodeU32(parts.length),
        ...parts.map((part) =>
          Buffer.concat([
            Uint8Array.of(part.kind),
            encodeOptStr(part.tag),
            encodeOptStr(part.id),
            encodeU32(part.leaves.length),
            ...part.leaves.map((leaf) =>
              Buffer.concat([
                Uint8Array.of(leaf.kind),
                encodeOptStr(leaf.tag),
                Buffer.from(leaf.hash, "hex"),
              ])
            ),
          ])
        ),
      ]);

    const set = await adoptNewSet(suite, "MCP deep diff");
    const gap = objectRecord(`<LiveSet/>`, 1);
    const beforeHead = objectRecord(
      `<MidiTrack Id="1"><DeviceChain><Mixer><Volume><Manual Value="1.0" /></Volume></Mixer><Devices><PluginDevice Id="2"><PluginDesc><Vst3PluginInfo Id="0"><Name Value="Serum 2" /><Preset><Vst3Preset Id=""><ProcessorState>`,
      1
    );
    const afterHead = objectRecord(
      `<MidiTrack Id="1"><DeviceChain><Mixer><Volume><Manual Value="0.501187" /></Volume></Mixer><Devices><PluginDevice Id="2"><PluginDesc><Vst3PluginInfo Id="0"><Name Value="Serum 2" /><Preset><Vst3Preset Id=""><ProcessorState>`,
      1
    );
    const tail = objectRecord(
      `</ProcessorState></Vst3Preset></Preset></Vst3PluginInfo></PluginDesc></PluginDevice></Devices></DeviceChain></MidiTrack>`,
      1
    );
    const blobBefore = objectRecord("mcp-blob-v1", 1);
    const blobAfter = objectRecord("mcp-blob-v2", 1);
    const sideBefore = objectRecord("mcp-side-1", 1);
    const sideAfter = objectRecord("mcp-side-2", 1);

    const fromTree = objectRecord(
      encodeTree([
        { kind: 0, leaves: [{ kind: 0, hash: gap.hash }] },
        {
          kind: 1,
          tag: "MidiTrack",
          id: "1",
          leaves: [
            { kind: 0, hash: beforeHead.hash },
            { kind: 1, tag: "ProcessorState", hash: blobBefore.hash },
            { kind: 0, hash: tail.hash },
          ],
        },
      ]),
      3
    );
    const toTree = objectRecord(
      encodeTree([
        { kind: 0, leaves: [{ kind: 0, hash: gap.hash }] },
        {
          kind: 1,
          tag: "MidiTrack",
          id: "1",
          leaves: [
            { kind: 0, hash: afterHead.hash },
            { kind: 1, tag: "ProcessorState", hash: blobAfter.hash },
            { kind: 0, hash: tail.hash },
          ],
        },
      ]),
      3
    );

    const records = [
      gap,
      beforeHead,
      afterHead,
      tail,
      blobBefore,
      blobAfter,
      sideBefore,
      sideAfter,
      fromTree,
      toTree,
    ];

    try {
      for (const rec of records) {
        await acceptRecord(set.repoId, owner.userId, rec);
      }
      const meta = (tempo: string) => ({
        tempo,
        timeSignature: "4/4",
        rootNote: null,
        scale: null,
        tracksCount: 1,
        scenesCount: 0,
        dawVersion: "12.1",
        structure: {
          tracks: [{ id: 1, kind: "midi", name: "Lead", devices: ["Serum 2"] }],
        },
        samplePaths: [],
      });
      const a = savePayload("mcp-dd-a", T0, {
        tree: fromTree.hash,
        side: sideBefore.hash,
        meta: meta("120"),
      });
      const b = savePayload("mcp-dd-b", T0 + MINUTE, {
        tree: toTree.hash,
        side: sideAfter.hash,
        meta: meta("124"),
      });
      await pushSaves(suite, set, "main", [a, b]);
      const cA = commitPayload("mcp-dd-ca", null, [a], {
        saves: [
          {
            hash: a.hash,
            objects: [
              fromTree.hash,
              sideBefore.hash,
              gap.hash,
              beforeHead.hash,
              blobBefore.hash,
              tail.hash,
            ],
          },
        ],
      });
      const cB = commitPayload("mcp-dd-cb", cA.hash, [b], {
        saves: [
          {
            hash: b.hash,
            objects: [
              toTree.hash,
              sideAfter.hash,
              gap.hash,
              afterHead.hash,
              blobAfter.hash,
              tail.hash,
            ],
          },
        ],
      });
      expect((await pushCommits(suite, set, "main", [cA, cB])).status).toBe(
        201
      );

      // Delete Blob files on disk to verify MCP deep diff never reads them.
      await rm(storedFilePath(objectKey(blobBefore.hash)), { force: true });
      await rm(storedFilePath(objectKey(blobAfter.hash)), { force: true });

      const saveA = await saveOf(set.sessionId, a.hash);
      const saveB = await saveOf(set.sessionId, b.hash);
      const token = await mintMcpToken(owner, ["read"]);
      const { body } = await callTool(token, "diff_commits", {
        sessionId: set.sessionId,
        from: `save:${saveA!.id}`,
        to: `save:${saveB!.id}`,
        deep: true,
      });

      const result = contentOf<{
        from: number;
        to: number;
        changed: boolean;
        deep: {
          status: string;
          fromSaveId: number;
          toSaveId: number;
          diff: {
            tracks: {
              name: string;
              mixer?: { volumeDb?: { from: number | null; to: number | null } };
              devices: { name: string; blobChanged: boolean }[];
            }[];
          };
        };
      }>(body);
      expect(result.from).toBe(saveA!.id);
      expect(result.to).toBe(saveB!.id);
      expect(result.changed).toBe(true);
      expect(result.deep).toMatchObject({
        status: "ok",
        fromSaveId: saveA!.id,
        toSaveId: saveB!.id,
        diff: {
          truncated: false,
          tracks: [
            {
              id: 1,
              name: "Lead",
              mixer: { volumeDb: { from: 0, to: -6 } },
              devices: [
                expect.objectContaining({
                  name: "Serum 2",
                  isPlugin: true,
                  blobChanged: true,
                }),
              ],
            },
          ],
        },
      });
    } finally {
      clearDeepDiffCache();
      await removeObjects(records.map((r) => r.hash));
    }
  });

  it("get_commit answers one commit with the saves it covers and their meta", async () => {
    suite.requireProject();
    const { set, c2, firstCommitId, second } = await seedHistory("Get commit");
    const token = await mintMcpToken(owner, ["read"]);
    // The id comes from list_commits, the way an agent reaches a commit.
    const listed = await callTool(token, "list_commits", {
      sessionId: set.sessionId,
    });
    const row = contentOf<{ commits: { id: number; hash: string }[] }>(
      listed.body
    ).commits.find((c) => c.hash === c2.hash);
    const { body } = await callTool(token, "get_commit", { id: row!.id });
    const commit = contentOf<{ saves: { meta: unknown }[] }>(body);
    expect(commit).toMatchObject({
      hash: c2.hash,
      branch: "main",
      saveHash: second.hash,
    });
    expect(commit.saves).toHaveLength(1);
    expect(commit.saves[0]!.meta).toMatchObject({ tempo: "128" });

    const missing = await callTool(token, "get_commit", {
      id: firstCommitId + 1_000_000,
    });
    expect((missing.body as ToolResult).result.isError).toBe(true);
    expect((missing.body as ToolResult).result.content[0]?.text).toContain(
      "commit not found"
    );
  });

  it("get_repo returns one repo with its sets and active branch metadata", async () => {
    suite.requireProject();
    const { set, c2, second } = await seedHistory("Get repo");
    const token = await mintMcpToken(owner, ["read"]);

    const { body } = await callTool(token, "get_repo", {
      repoId: set.repoId,
    });
    const repo = contentOf<{
      id: number;
      sets: {
        ditSetId: string;
        sessionId: number;
        relativePath: string;
        currentBranch: string | null;
        branches: {
          name: string;
          headCommitHash: string | null;
          saveHash: string | null;
        }[];
      }[];
    }>(body);
    expect(repo.id).toBe(set.repoId);
    expect(repo.sets).toEqual([
      expect.objectContaining({
        ditSetId: set.ditSetId,
        sessionId: set.sessionId,
        relativePath: "Get repo.als",
        currentBranch: "side",
        branches: [
          expect.objectContaining({
            name: "main",
            headCommitHash: c2.hash,
            saveHash: second.hash,
          }),
          expect.objectContaining({
            name: "side",
          }),
        ],
      }),
    ]);

    const missing = await callTool(token, "get_repo", {
      repoId: set.repoId + 1_000_000,
    });
    expect((missing.body as ToolResult).result.isError).toBe(true);
    expect((missing.body as ToolResult).result.content[0]?.text).toContain(
      "repo not found"
    );
  });

  it("list_branches returns active branches with counts and current flag", async () => {
    suite.requireProject();
    const { set, c2 } = await seedHistory("List branches");
    const token = await mintMcpToken(owner, ["read"]);

    const { body } = await callTool(token, "list_branches", {
      sessionId: set.sessionId,
    });
    const { branches: listed } = contentOf<{
      branches: {
        id: number;
        name: string;
        headCommitHash: string | null;
        isCurrent: boolean;
        commitCount: number;
        saveCount: number;
      }[];
    }>(body);
    expect(listed).toEqual([
      expect.objectContaining({
        name: "main",
        headCommitHash: c2.hash,
        isCurrent: false,
        commitCount: 2,
        saveCount: 2,
      }),
      expect.objectContaining({
        name: "side",
        isCurrent: true,
        commitCount: 1,
        saveCount: 1,
      }),
    ]);
  });

  it("answers not found to a caller outside the project from every tool", async () => {
    suite.requireProject();
    const { set, firstCommitId } = await seedHistory("Outsider");
    const token = await mintMcpToken(outsider, ["read"]);
    const calls: [string, Record<string, unknown>, string][] = [
      ["list_repos", { projectId: suite.projectId }, "project not found"],
      ["get_repo", { repoId: set.repoId }, "repo not found"],
      ["list_branches", { sessionId: set.sessionId }, "session not found"],
      ["list_commits", { sessionId: set.sessionId }, "session not found"],
      ["get_commit", { id: firstCommitId }, "commit not found"],
      [
        "diff_commits",
        { sessionId: set.sessionId, from: "save:1", to: "save:2" },
        "session not found",
      ],
    ];
    for (const [name, input, message] of calls) {
      const { body } = await callTool(token, name, input);
      const { result } = body as ToolResult;
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain(message);
    }
  });
});
