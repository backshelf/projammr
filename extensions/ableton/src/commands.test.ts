import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  handleCommitCommand,
  handleNoteCommand,
  handleSyncCommentsCommand,
  runCommandSafely,
  type CommandHost,
  type CuePointLike,
} from "./commands.js";
import type { ActiveSetResult, DitIpcClient } from "./dit-ipc.js";

const ACTIVE_SET: ActiveSetResult = {
  found: true,
  projectRoot: "/music/Canopy Project",
  setPath: "/music/Canopy Project/Canopy.als",
  setFile: "Canopy.als",
  hasDit: true,
  instance: "https://projammr.example",
  hubRepoId: 7,
  ditSetId: "abc123",
  sessionId: 42,
  signedIn: true,
};

function decodeDialogUrl(url: string): string {
  const prefix = "data:text/html;charset=utf-8,";
  assert.ok(url.startsWith(prefix), `expected data URL, got ${url}`);
  return decodeURIComponent(url.slice(prefix.length));
}

function makeHost(options: {
  dialogResponses: string[];
  createCuePoint?: (time: number) => Promise<CuePointLike>;
  signatureNumerator?: number;
  signatureDenominator?: number;
}) {
  const shownHtml: string[] = [];
  const progressUpdates: Array<{ message: string; progress?: number }> = [];
  const createdCues: CuePointLike[] = [];
  let dialogIndex = 0;

  const host: CommandHost = {
    song: {
      tempo: 120,
      ...(options.signatureNumerator !== undefined
        ? { signatureNumerator: options.signatureNumerator }
        : {}),
      ...(options.signatureDenominator !== undefined
        ? { signatureDenominator: options.signatureDenominator }
        : {}),
      cuePoints: [],
      async createCuePoint(time) {
        if (options.createCuePoint) {
          return options.createCuePoint(time);
        }
        const cue: CuePointLike = { time, name: "" };
        createdCues.push(cue);
        return cue;
      },
    },
    tempDirectory: undefined,
    collectSamplePaths: () => [],
    resolveTrackName: (handle) => String(handle),
    async showModalDialog(url) {
      shownHtml.push(decodeDialogUrl(url));
      return options.dialogResponses[dialogIndex++] ?? '{"action":"cancel"}';
    },
    async withinProgressDialog(_title, _opts, task) {
      await task(async (message, progress) => {
        progressUpdates.push(
          progress === undefined ? { message } : { message, progress }
        );
      });
    },
    withinTransaction(fn) {
      return fn();
    },
  };

  return { host, shownHtml, progressUpdates, createdCues };
}

function makeDit(
  overrides: Partial<
    Pick<
      DitIpcClient,
      | "ping"
      | "activeSet"
      | "status"
      | "suggestedCommit"
      | "showPanel"
      | "commit"
      | "commentTarget"
      | "addComment"
      | "listComments"
    >
  > = {}
) {
  return {
    ping: async () => true,
    activeSet: async () => ACTIVE_SET,
    status: async () => ({
      sets: [
        {
          setId: "abc123",
          file: "Canopy.als",
          branch: "main",
          savesSinceCommit: 2,
          workingChanged: true,
          pendingSaves: 0,
          pendingCommits: 0,
          pendingSamples: 0,
        },
      ],
    }),
    suggestedCommit: async () => ({ message: "+1 track", firstCommit: false }),
    showPanel: async () => undefined,
    commit: async () => ({ id: "deadbeef", message: "+1 track" }),
    commentTarget: async () => ({
      targetType: "track_audio" as const,
      targetId: 99,
      label: "Canopy · v2",
    }),
    addComment: async () => ({
      id: 1,
      content: "note",
      positionMs: 8000,
      resolvedAt: null,
      user: { name: "Spence" },
    }),
    listComments: async () => ({
      target: {
        targetType: "track_audio" as const,
        targetId: 99,
        label: "Canopy · v2",
      },
      comments: [
        {
          id: 11,
          content: "snare hot",
          positionMs: 4000,
          resolvedAt: null,
          user: { name: "Spence" },
        },
      ],
    }),
    ...overrides,
  };
}

describe("Ableton command error surfacing (UI-26)", () => {
  it("surfaces DitCommitResult.pushError in an error dialog instead of reporting silent success", async () => {
    const { host, shownHtml, progressUpdates } = makeHost({
      dialogResponses: [
        JSON.stringify({
          action: "commit",
          message: "chorus mix",
          noPush: false,
        }),
        JSON.stringify({ action: "close" }),
      ],
    });
    const dit = makeDit({
      commit: async () => ({
        id: "abc1234",
        message: "chorus mix",
        pushError: "Storage quota exceeded",
      }),
    });

    await runCommandSafely(host, "Commit", () =>
      handleCommitCommand(host, dit)
    );

    assert.equal(
      shownHtml.length,
      2,
      "expected commit dialog + push error dialog"
    );
    assert.match(shownHtml[1]!, /Storage quota exceeded/);
    assert.match(shownHtml[1]!, /chorus mix/);
    assert.doesNotMatch(
      progressUpdates.at(-1)?.message ?? "",
      /^Committed: chorus mix$/
    );
  });

  it("surfaces commit IPC rejections in an error dialog", async () => {
    const { host, shownHtml } = makeHost({
      dialogResponses: [
        JSON.stringify({ action: "commit", message: "mix", noPush: false }),
        JSON.stringify({ action: "close" }),
      ],
    });
    const dit = makeDit({
      commit: async () => {
        throw new Error("Repo is locked by another writer.");
      },
    });

    await runCommandSafely(host, "Commit", () =>
      handleCommitCommand(host, dit)
    );

    assert.equal(shownHtml.length, 2);
    assert.match(shownHtml[1]!, /Repo is locked by another writer\./);
  });

  it("surfaces addComment rejections in an error dialog and ignores empty note content", async () => {
    const { host, shownHtml } = makeHost({
      dialogResponses: [
        JSON.stringify({
          action: "submit",
          content: "bring snare up",
          addCuePoint: true,
          postToProjammr: true,
        }),
        JSON.stringify({ action: "close" }),
      ],
    });
    const dit = makeDit({
      addComment: async () => {
        throw new Error("Projammr returned 503 Service Unavailable.");
      },
    });

    await runCommandSafely(host, "Add note", () =>
      handleNoteCommand(host, dit, {
        selected_lanes: ["Drums"],
        time_selection_start: 16,
        time_selection_end: 32,
      })
    );

    assert.equal(shownHtml.length, 2);
    assert.match(shownHtml[1]!, /503 Service Unavailable/);

    // Blank content returned from dialog must not create cue point or post comment.
    let addCommentCalls = 0;
    const emptyHost = makeHost({
      dialogResponses: [
        JSON.stringify({
          action: "submit",
          content: "   ",
          addCuePoint: true,
          postToProjammr: true,
        }),
      ],
    });
    await runCommandSafely(emptyHost.host, "Add note", () =>
      handleNoteCommand(
        emptyHost.host,
        makeDit({
          addComment: async () => {
            addCommentCalls += 1;
            throw new Error("should not be called");
          },
        }),
        {
          selected_lanes: ["Drums"],
          time_selection_start: 16,
          time_selection_end: 32,
        }
      )
    );
    assert.equal(emptyHost.createdCues.length, 0);
    assert.equal(addCommentCalls, 0);
  });

  it("surfaces sync-comments cue creation failures in an error dialog", async () => {
    const { host, shownHtml } = makeHost({
      dialogResponses: [
        JSON.stringify({ action: "sync", selectedIds: [11] }),
        JSON.stringify({ action: "close" }),
      ],
      createCuePoint: async () => {
        throw new Error("Live refused cue point creation.");
      },
    });

    await runCommandSafely(host, "Sync comments", () =>
      handleSyncCommentsCommand(host, makeDit())
    );

    assert.equal(shownHtml.length, 2);
    assert.match(shownHtml[1]!, /Live refused cue point creation\./);
  });

  it("formats note and synced comment bars using the Live song time signature", async () => {
    const noteHost = makeHost({
      dialogResponses: [JSON.stringify({ action: "cancel" })],
      signatureNumerator: 3,
      signatureDenominator: 4,
    });
    await handleNoteCommand(noteHost.host, makeDit(), {
      selected_lanes: ["Drums"],
      time_selection_start: 6,
      time_selection_end: 9,
    });
    // In 3/4, beat 6 is Bar 3.1 and beat 9 is Bar 4.1 (in 4/4 it would be 2.3–3.2).
    assert.match(noteHost.shownHtml[0]!, /Bars 3\.1–4\.1/);

    const syncHost = makeHost({
      dialogResponses: [JSON.stringify({ action: "cancel" })],
      signatureNumerator: 3,
      signatureDenominator: 4,
    });
    await handleSyncCommentsCommand(
      syncHost.host,
      makeDit({
        listComments: async () => ({
          target: {
            targetType: "track_audio",
            targetId: 99,
            label: "Canopy · v2",
          },
          comments: [
            {
              id: 12,
              content: "downbeat",
              positionMs: 3000, // 6 beats at 120 BPM -> Bar 3.1 in 3/4
              resolvedAt: null,
              user: { name: "Spence" },
            },
          ],
        }),
      })
    );
    assert.match(syncHost.shownHtml[0]!, /Bar 3\.1/);
  });

  it("opens the dit panel from Note and Sync Comments dialogs without creating cue points", async () => {
    let showPanelCalls = 0;
    const dit = makeDit({
      showPanel: async () => {
        showPanelCalls += 1;
      },
    });

    const noteHost = makeHost({
      dialogResponses: [JSON.stringify({ action: "open-panel" })],
    });
    await handleNoteCommand(noteHost.host, dit, {
      selected_lanes: ["Drums"],
      time_selection_start: 0,
      time_selection_end: 4,
    });
    assert.equal(showPanelCalls, 1);
    assert.equal(noteHost.createdCues.length, 0);

    const syncHost = makeHost({
      dialogResponses: [JSON.stringify({ action: "open-panel" })],
    });
    await handleSyncCommentsCommand(syncHost.host, dit);
    assert.equal(showPanelCalls, 2);
    assert.equal(syncHost.createdCues.length, 0);
  });
});
