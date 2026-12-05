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

import {
  handleCommitCommand,
  handleNoteCommand,
  handleSyncCommentsCommand,
  runCommandSafely,
  type CommandHost,
} from "./commands.js";
import { DitIpcClient } from "./dit-ipc.js";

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

function createCommandHost(context: ExtensionContext<"1.0.0">): CommandHost {
  return {
    get song() {
      return context.application.song;
    },
    get tempDirectory() {
      return context.environment.tempDirectory;
    },
    collectSamplePaths: () => collectSamplePaths(context.application.song),
    resolveTrackName: (handle) => {
      try {
        return context.getObjectFromHandle(
          handle as Parameters<typeof context.getObjectFromHandle>[0],
          Track
        ).name;
      } catch {
        return "Track";
      }
    },
    showModalDialog: (url, width, height) =>
      context.ui.showModalDialog(url, width, height),
    withinProgressDialog: (title, options, task) =>
      context.ui.withinProgressDialog(title, options, task),
    withinTransaction: (fn) => context.withinTransaction(fn),
  };
}

export function activate(activation: ActivationContext): void {
  const context = initialize(activation, "1.0.0");
  const host = createCommandHost(context);
  const dit = new DitIpcClient();

  context.commands.registerCommand(CMD_COMMIT, () => {
    void runCommandSafely(host, "Commit", () => handleCommitCommand(host, dit));
  });

  context.commands.registerCommand(CMD_NOTE, (arg: unknown) => {
    void runCommandSafely(host, "Add note", () =>
      handleNoteCommand(host, dit, arg as ArrangementSelection)
    );
  });

  context.commands.registerCommand(CMD_SYNC_COMMENTS, () => {
    void runCommandSafely(host, "Sync comments", () =>
      handleSyncCommentsCommand(host, dit)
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
