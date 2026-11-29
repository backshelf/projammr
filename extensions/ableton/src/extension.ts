import {
  AudioClip,
  Track,
  initialize,
  type ActivationContext,
  type ArrangementSelection,
  type ContextMenuScope,
  type ExtensionContext,
  type Song,
} from "@ableton-extensions/sdk";
import * as path from "node:path";

import {
  buildCommitDialog,
  type CommitDialogResult,
} from "./dialogs/commit.js";
import { buildNoteDialog, type NoteDialogResult } from "./dialogs/note.js";
import { dialogUrl } from "./dialogs/shared.js";
import {
  buildSyncCommentsDialog,
  type SyncCommentCandidate,
  type SyncCommentsDialogResult,
} from "./dialogs/sync-comments.js";
import {
  DitIpcClient,
  type ActiveSetResult,
  type CommentTarget,
} from "./dit-ipc.js";
import {
  formatBarsBeats,
  formatCueLabel,
  formatSelectionSummary,
  formatTimecode,
  hasMatchingCue,
  msToBeats,
} from "./time.js";

const CMD_COMMIT = "projammr.commitOrOpenDit";
const CMD_NOTE = "projammr.addNoteOrCuePoint";
const CMD_SYNC_COMMENTS = "projammr.syncCommentsToCuePoints";

const SET_ACTION_SCOPES: readonly ContextMenuScope<"1.0.0">[] = [
  "AudioTrack",
  "MidiTrack",
  "Scene",
  "AudioClip",
  "MidiClip",
  "ClipSlot",
];

const SYNC_SCOPES: readonly ContextMenuScope<"1.0.0">[] = [
  "AudioTrack",
  "MidiTrack",
  "Scene",
];

const SELECTION_SCOPES: readonly ContextMenuScope<"1.0.0">[] = [
  "AudioTrack.ArrangementSelection",
  "MidiTrack.ArrangementSelection",
];

function collectSamplePaths(song: Song<"1.0.0">): string[] {
  const paths: string[] = [];
  for (const track of song.tracks) {
    for (const clip of track.arrangementClips) {
      if (clip instanceof AudioClip && clip.filePath) {
        paths.push(clip.filePath);
      }
    }
    for (const slot of track.clipSlots) {
      if (slot.clip instanceof AudioClip && slot.clip.filePath) {
        paths.push(slot.clip.filePath);
      }
    }
  }
  return paths;
}

function setNameOf(active: ActiveSetResult | null): string {
  if (!active || !active.found) return "Untitled Set";
  if (active.setFile) return path.basename(active.setFile, ".als");
  if (active.projectRoot) {
    return path.basename(active.projectRoot).replace(/ Project$/i, "");
  }
  return "Untitled Set";
}

function parseDialogResult<T>(raw: string): T | null {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

type ActiveSetLookup =
  | { ok: true; active: ActiveSetResult }
  | { ok: false; ditRunning: boolean; reason: string };

async function queryActiveSet(
  dit: DitIpcClient,
  song: Song<"1.0.0">
): Promise<ActiveSetLookup> {
  const ditRunning = await dit.ping();
  if (!ditRunning) {
    return {
      ok: false,
      ditRunning: false,
      reason:
        "The dit menu bar app isn\u2019t running. Launch dit to connect to Projammr.",
    };
  }
  try {
    const active = await dit.activeSet(collectSamplePaths(song));
    return { ok: true, active };
  } catch (err) {
    return {
      ok: false,
      ditRunning: true,
      reason: err instanceof Error ? err.message : String(err),
    };
  }
}

function validateProjammrSession(
  lookup: ActiveSetLookup
):
  | { ok: true; active: ActiveSetResult; sessionId: number }
  | { ok: false; reason: string } {
  if (!lookup.ok) {
    return { ok: false, reason: lookup.reason };
  }
  const { active } = lookup;
  if (!active.found || !active.projectRoot) {
    return {
      ok: false,
      reason: "Save this Live Set first so dit can find it.",
    };
  }
  if (!active.hasDit) {
    return {
      ok: false,
      reason: "This project folder is not tracked by dit.",
    };
  }
  if (!active.instance) {
    return { ok: false, reason: "No Projammr instance configured in dit." };
  }
  if (active.sessionId === null) {
    return {
      ok: false,
      reason: "This set hasn\u2019t been pushed to Projammr yet.",
    };
  }
  if (!active.signedIn) {
    return {
      ok: false,
      reason: "Not signed in to Projammr. Sign in from the dit menu bar app.",
    };
  }
  return { ok: true, active, sessionId: active.sessionId };
}

async function handleCommitCommand(
  context: ExtensionContext<"1.0.0">,
  dit: DitIpcClient
): Promise<void> {
  const song = context.application.song;
  const lookup = await queryActiveSet(dit, song);
  const ditRunning = lookup.ok ? true : lookup.ditRunning;
  const active = lookup.ok ? lookup.active : null;

  let setName = setNameOf(active);
  let branch = "main";
  let savesSinceCommit = 0;
  let workingChanged = false;
  let firstCommit = false;
  let suggestedMessage = "";
  let error: string | null = null;

  if (!lookup.ok) {
    error = lookup.reason;
  } else if (!active || !active.found || !active.projectRoot) {
    error = "Could not locate a saved Live Set on disk. Save the set first.";
  } else if (!active.hasDit) {
    error = `Project folder "${path.basename(active.projectRoot)}" isn\u2019t tracked by dit yet.`;
  } else {
    try {
      const status = await dit.status(
        active.projectRoot,
        active.setFile ?? undefined
      );
      const row =
        status.sets.find((s) => s.file === active.setFile) ?? status.sets[0];
      if (row) {
        setName = path.basename(row.file, ".als");
        branch = row.branch;
        savesSinceCommit = row.savesSinceCommit;
        workingChanged = row.workingChanged;
        if (row.workingChanged) {
          const suggestion = await dit.suggestedCommit(
            active.projectRoot,
            row.file
          );
          suggestedMessage = suggestion.message ?? "";
          firstCommit = suggestion.firstCommit;
        }
      }
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    }
  }

  const canCommit = ditRunning && !error && workingChanged;
  const html = buildCommitDialog({
    setName,
    branch,
    savesSinceCommit,
    workingChanged,
    firstCommit,
    suggestedMessage,
    error,
    ditRunning,
  });

  const url = dialogUrl(html, context.environment.tempDirectory, "commit");
  const raw = await context.ui.showModalDialog(url, 420, canCommit ? 300 : 195);
  const result = parseDialogResult<CommitDialogResult>(raw);
  if (!result || result.action === "cancel") return;

  if (result.action === "open-panel") {
    await dit.showPanel();
    return;
  }

  if (result.action === "commit" && active?.projectRoot) {
    const projectRoot = active.projectRoot;
    await context.ui.withinProgressDialog(
      "Committing in dit…",
      { progress: 25 },
      async (update) => {
        const committed = await dit.commit(projectRoot, {
          message: result.message,
          noPush: result.noPush,
          ...(active.setFile ? { setFile: active.setFile } : {}),
          onStderr: (line) => {
            const trimmed = line.trim();
            if (trimmed) void update(trimmed);
          },
        });
        await update(`Committed: ${committed.message}`, 100);
        console.log(
          `[projammr] committed ${committed.id}: ${committed.message}`
        );
      }
    );
  }
}

async function handleNoteCommand(
  context: ExtensionContext<"1.0.0">,
  dit: DitIpcClient,
  selection: ArrangementSelection
): Promise<void> {
  const song = context.application.song;
  const tempo = song.tempo;
  const trackNames = selection.selected_lanes.map((handle) => {
    try {
      return context.getObjectFromHandle(handle, Track).name;
    } catch {
      return "Track";
    }
  });
  const summary = formatSelectionSummary(
    selection.time_selection_start,
    selection.time_selection_end,
    tempo
  );

  const lookup = await queryActiveSet(dit, song);
  const active = lookup.ok ? lookup.active : null;
  const validated = validateProjammrSession(lookup);

  let target: CommentTarget | null = null;
  let projammrReason: string | null = null;
  if (!validated.ok) {
    projammrReason = validated.reason;
  } else {
    try {
      target = await dit.commentTarget(validated.sessionId);
    } catch (err) {
      projammrReason = err instanceof Error ? err.message : String(err);
    }
  }

  const html = buildNoteDialog({
    setName: setNameOf(active),
    trackNames,
    barRange: summary.barRange,
    timeRange: summary.timeRange,
    positionMs: summary.positionMs,
    canPostToProjammr: target !== null,
    projammrTargetLabel: target?.label ?? null,
    projammrReason,
  });

  const url = dialogUrl(html, context.environment.tempDirectory, "note");
  const raw = await context.ui.showModalDialog(url, 440, 320);
  const result = parseDialogResult<NoteDialogResult>(raw);
  if (!result || result.action !== "submit") return;

  const trackPrefix =
    trackNames.length > 0 ? `[${trackNames.join(", ")}] ` : "";

  if (result.addCuePoint) {
    const label = formatCueLabel(`${trackPrefix}${result.content}`);
    const cue = await song.createCuePoint(selection.time_selection_start);
    cue.name = label;
  }

  if (result.postToProjammr && target) {
    const commentBody = `${trackPrefix}(${summary.barRange}) ${result.content}`;
    const commentTarget = target;
    await context.ui.withinProgressDialog(
      "Posting comment to Projammr…",
      { progress: 50 },
      async (update) => {
        await dit.addComment({
          targetType: commentTarget.targetType,
          targetId: commentTarget.targetId,
          content: commentBody,
          positionMs:
            commentTarget.targetType === "track_audio"
              ? summary.positionMs
              : null,
        });
        await update("Posted to Projammr", 100);
      }
    );
  }
}

async function handleSyncCommentsCommand(
  context: ExtensionContext<"1.0.0">,
  dit: DitIpcClient
): Promise<void> {
  const song = context.application.song;
  const tempo = song.tempo;
  const lookup = await queryActiveSet(dit, song);
  const active = lookup.ok ? lookup.active : null;
  const validated = validateProjammrSession(lookup);

  let targetLabel: string | null = null;
  let items: SyncCommentCandidate[] = [];
  let error: string | null = null;

  if (!validated.ok) {
    error = validated.reason;
  } else {
    try {
      const listed = await dit.listComments(validated.sessionId);
      targetLabel = listed.target.label;
      const existingCues = song.cuePoints.map((cue) => ({
        time: cue.time,
        name: cue.name,
      }));
      items = listed.comments
        .filter(
          (comment): comment is typeof comment & { positionMs: number } =>
            typeof comment.positionMs === "number" &&
            comment.resolvedAt === null
        )
        .map((comment) => {
          const beat = msToBeats(comment.positionMs, tempo);
          const author = comment.user?.name ?? comment.user?.email ?? null;
          const label = formatCueLabel(comment.content, author);
          return {
            id: comment.id,
            label,
            beat,
            barLabel: formatBarsBeats(beat),
            timecode: formatTimecode(comment.positionMs),
            alreadyExists: hasMatchingCue(existingCues, beat, label),
          };
        });
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    }
  }

  const html = buildSyncCommentsDialog({
    setName: setNameOf(active),
    targetLabel,
    tempo,
    items,
    error,
  });

  const height = error || items.length === 0 ? 200 : 370;
  const url = dialogUrl(
    html,
    context.environment.tempDirectory,
    "sync-comments"
  );
  const raw = await context.ui.showModalDialog(url, 450, height);
  const result = parseDialogResult<SyncCommentsDialogResult>(raw);
  if (!result || result.action !== "sync" || result.selectedIds.length === 0) {
    return;
  }

  const chosen = new Set(result.selectedIds);
  const toCreate = items.filter(
    (item) => chosen.has(item.id) && !item.alreadyExists
  );
  if (toCreate.length === 0) return;

  // Group all cue point creations into one undo step, then all renames into a second undo step,
  // since `withinTransaction` is strictly synchronous and cannot await inside its callback.
  const cues = await context.withinTransaction(() =>
    Promise.all(toCreate.map((item) => song.createCuePoint(item.beat)))
  );
  context.withinTransaction(() => {
    cues.forEach((cue, index) => {
      const item = toCreate[index];
      if (item) {
        cue.name = item.label;
      }
    });
  });
  console.log(
    `[projammr] added ${toCreate.length} cue point(s) from Projammr comments`
  );
}

export function activate(activation: ActivationContext): void {
  const context = initialize(activation, "1.0.0");
  const dit = new DitIpcClient();

  context.commands.registerCommand(CMD_COMMIT, () => {
    void handleCommitCommand(context, dit).catch((err) =>
      console.error("[projammr] commit command failed:", err)
    );
  });

  context.commands.registerCommand(CMD_NOTE, (arg: unknown) => {
    void handleNoteCommand(context, dit, arg as ArrangementSelection).catch(
      (err) => console.error("[projammr] note command failed:", err)
    );
  });

  context.commands.registerCommand(CMD_SYNC_COMMENTS, () => {
    void handleSyncCommentsCommand(context, dit).catch((err) =>
      console.error("[projammr] sync comments command failed:", err)
    );
  });

  for (const scope of SET_ACTION_SCOPES) {
    void context.ui.registerContextMenuAction(
      scope,
      "Projammr: Commit / Open dit…",
      CMD_COMMIT
    );
  }

  for (const scope of SYNC_SCOPES) {
    void context.ui.registerContextMenuAction(
      scope,
      "Projammr: Sync Comments to Cue Points…",
      CMD_SYNC_COMMENTS
    );
  }

  for (const scope of SELECTION_SCOPES) {
    void context.ui.registerContextMenuAction(
      scope,
      "Projammr: Add Note / Cue Point…",
      CMD_NOTE
    );
  }
}
