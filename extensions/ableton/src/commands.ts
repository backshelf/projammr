import * as path from "node:path";

import {
  buildCommitDialog,
  type CommitDialogResult,
} from "./dialogs/commit.js";
import { buildErrorDialog } from "./dialogs/error.js";
import { buildNoteDialog, type NoteDialogResult } from "./dialogs/note.js";
import { dialogUrl } from "./dialogs/shared.js";
import {
  buildSyncCommentsDialog,
  type SyncCommentCandidate,
  type SyncCommentsDialogResult,
} from "./dialogs/sync-comments.js";
import type {
  ActiveSetResult,
  CommentTarget,
  DitCommitResult,
  DitIpcClient,
} from "./dit-ipc.js";
import {
  beatsPerBarFromSignature,
  formatBarsBeats,
  formatCueLabel,
  formatSelectionSummary,
  formatTimecode,
  hasMatchingCue,
  msToBeats,
} from "./time.js";

export interface CuePointLike {
  time: number;
  name: string;
}

export interface SongLike {
  readonly tempo: number;
  readonly signatureNumerator?: number;
  readonly signatureDenominator?: number;
  readonly cuePoints: readonly CuePointLike[];
  createCuePoint(time: number): Promise<CuePointLike>;
}

function beatsPerBarOf(song: SongLike): number {
  const raw = song as SongLike & {
    readonly signature_numerator?: number;
    readonly signature_denominator?: number;
  };
  const numerator = raw.signatureNumerator ?? raw.signature_numerator;
  const denominator = raw.signatureDenominator ?? raw.signature_denominator;
  return beatsPerBarFromSignature(numerator, denominator);
}

export interface ArrangementSelectionLike {
  readonly selected_lanes: readonly unknown[];
  readonly time_selection_start: number;
  readonly time_selection_end: number;
}

export interface CommandHost {
  readonly song: SongLike;
  readonly tempDirectory: string | undefined;
  collectSamplePaths(): string[];
  resolveTrackName(handle: unknown): string;
  showModalDialog(url: string, width: number, height: number): Promise<string>;
  withinProgressDialog(
    title: string,
    options: { progress?: number },
    task: (
      update: (message: string, progress?: number) => Promise<void>
    ) => Promise<void>
  ): Promise<void>;
  withinTransaction<T>(fn: () => T): T;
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
  dit: Pick<DitIpcClient, "ping" | "activeSet">,
  samplePaths: readonly string[]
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
    const active = await dit.activeSet(samplePaths);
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

export async function handleCommitCommand(
  host: CommandHost,
  dit: Pick<
    DitIpcClient,
    "ping" | "activeSet" | "status" | "suggestedCommit" | "showPanel" | "commit"
  >
): Promise<void> {
  const lookup = await queryActiveSet(dit, host.collectSamplePaths());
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

  const url = dialogUrl(html, host.tempDirectory, "commit");
  const raw = await host.showModalDialog(url, 420, canCommit ? 300 : 195);
  const result = parseDialogResult<CommitDialogResult>(raw);
  if (!result || result.action === "cancel") return;

  if (result.action === "open-panel") {
    await dit.showPanel();
    return;
  }

  if (result.action === "commit" && active?.projectRoot) {
    const projectRoot = active.projectRoot;
    let committed: DitCommitResult | null = null;
    await host.withinProgressDialog(
      "Committing in dit…",
      { progress: 25 },
      async (update) => {
        committed = await dit.commit(projectRoot, {
          message: result.message,
          noPush: result.noPush,
          ...(active.setFile ? { setFile: active.setFile } : {}),
          onStderr: (line) => {
            const trimmed = line.trim();
            if (trimmed) void update(trimmed);
          },
        });
        if (committed.pushError?.trim()) {
          await update("Committed locally (push failed)", 100);
        } else {
          await update(`Committed: ${committed.message}`, 100);
        }
        console.log(
          `[projammr] committed ${committed.id}: ${committed.message}`
        );
      }
    );
    const completed = committed as DitCommitResult | null;
    const pushError = completed?.pushError?.trim();
    if (completed && pushError) {
      await showErrorDialog(host, {
        title: "Push failed",
        heading: "Committed locally, push failed",
        message: pushError,
        detail: `Commit: ${completed.message}`,
      });
    }
  }
}

export async function handleNoteCommand(
  host: CommandHost,
  dit: Pick<
    DitIpcClient,
    "ping" | "activeSet" | "commentTarget" | "addComment" | "showPanel"
  >,
  selection: ArrangementSelectionLike
): Promise<void> {
  const song = host.song;
  const tempo = song.tempo;
  const beatsPerBar = beatsPerBarOf(song);
  const trackNames = selection.selected_lanes.map((handle) =>
    host.resolveTrackName(handle)
  );
  const summary = formatSelectionSummary(
    selection.time_selection_start,
    selection.time_selection_end,
    tempo,
    beatsPerBar
  );

  const lookup = await queryActiveSet(dit, host.collectSamplePaths());
  const ditRunning = lookup.ok ? true : lookup.ditRunning;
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
    ditRunning,
  });

  const url = dialogUrl(html, host.tempDirectory, "note");
  const raw = await host.showModalDialog(url, 440, 320);
  const result = parseDialogResult<NoteDialogResult>(raw);
  if (!result || result.action === "cancel") return;
  if (result.action === "open-panel") {
    await dit.showPanel();
    return;
  }
  const content = result.content.trim();
  if (!content) return;

  const trackPrefix =
    trackNames.length > 0 ? `[${trackNames.join(", ")}] ` : "";

  if (result.addCuePoint) {
    const label = formatCueLabel(`${trackPrefix}${content}`);
    const cue = await song.createCuePoint(selection.time_selection_start);
    cue.name = label;
  }

  if (result.postToProjammr && target) {
    const commentBody = `${trackPrefix}(${summary.barRange}) ${content}`;
    const commentTarget = target;
    await host.withinProgressDialog(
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

export async function handleSyncCommentsCommand(
  host: CommandHost,
  dit: Pick<DitIpcClient, "ping" | "activeSet" | "listComments" | "showPanel">
): Promise<void> {
  const song = host.song;
  const tempo = song.tempo;
  const beatsPerBar = beatsPerBarOf(song);
  const lookup = await queryActiveSet(dit, host.collectSamplePaths());
  const ditRunning = lookup.ok ? true : lookup.ditRunning;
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
            barLabel: formatBarsBeats(beat, beatsPerBar),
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
    ditRunning,
  });

  const height = error || items.length === 0 ? 200 : 370;
  const url = dialogUrl(html, host.tempDirectory, "sync-comments");
  const raw = await host.showModalDialog(url, 450, height);
  const result = parseDialogResult<SyncCommentsDialogResult>(raw);
  if (!result || result.action === "cancel") return;
  if (result.action === "open-panel") {
    await dit.showPanel();
    return;
  }
  if (result.selectedIds.length === 0) {
    return;
  }

  const chosen = new Set(result.selectedIds);
  const toCreate = items.filter(
    (item) => chosen.has(item.id) && !item.alreadyExists
  );
  if (toCreate.length === 0) return;

  // Group all cue point creations into one undo step, then all renames into a second undo step,
  // since `withinTransaction` is strictly synchronous and cannot await inside its callback.
  const cues = await host.withinTransaction(() =>
    Promise.all(toCreate.map((item) => song.createCuePoint(item.beat)))
  );
  host.withinTransaction(() => {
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

export async function showErrorDialog(
  host: Pick<CommandHost, "tempDirectory" | "showModalDialog">,
  options: {
    title: string;
    heading: string;
    message: string;
    detail?: string;
  }
): Promise<void> {
  try {
    const html = buildErrorDialog(options);
    const url = dialogUrl(html, host.tempDirectory, "error");
    await host.showModalDialog(url, 420, 220);
  } catch (dialogErr) {
    console.error("[projammr] failed to show error dialog:", dialogErr);
  }
}

export async function runCommandSafely(
  host: CommandHost,
  label: string,
  action: () => Promise<void>
): Promise<void> {
  try {
    await action();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[projammr] ${label} failed:`, err);
    await showErrorDialog(host, {
      title: `${label} failed`,
      heading: `${label} failed`,
      message,
    });
  }
}
