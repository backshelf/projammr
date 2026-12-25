import { clientSearchProject } from "@/components/command-palette/use-search";
import type { ActionContext } from "@/components/commands/types";
import { trackToPlayable } from "@/components/music-player/play-track";
import {
  LAB_AUDITIONS,
  labAuditionOn,
  toggleLabAudition,
  type LabAuditionKey,
} from "@/lib/dsp/lab-auditions";
import {
  heardLab,
  PITCH_MAX,
  PITCH_MIN,
  SPEED_MAX,
  SPEED_MIN,
} from "@/lib/dsp/lab-settings";
import {
  ArrowsUpDown,
  CornerDownRight,
  Flask,
  Gauge,
  Play as PlayIcon,
  PlaylistAdd,
  TrackNext,
  Volume,
} from "@backshelf/icons";
import { isActionError } from "@workspace/api/lib/action-result";
import {
  asSearchResult,
  isInProject,
  localRow,
  searchRows,
  type PrefixCommand,
  type PrefixRow,
} from "./types";

async function resolveTracks(
  remainder: string,
  ctx: ActionContext,
  signal: AbortSignal
): Promise<PrefixRow[]> {
  if (ctx.projectId === null) return [];
  const data = await clientSearchProject(ctx.projectId, remainder, signal, {
    types: ["track"],
    limit: ctx.resultCap,
  });
  if (isActionError(data)) return [];
  return searchRows(data.filter((result) => !result.isComment));
}

async function playTrackResult(
  row: PrefixRow,
  playback: ActionContext["playback"]
) {
  const result = asSearchResult(row);
  if (!result) return null;
  const items = await trackToPlayable(result.id, playback, result.title);
  return items && items.length > 0 ? items : null;
}

function parseVolumePercent(remainder: string): number | null {
  const n = Number(remainder.trim());
  if (!Number.isFinite(n) || n < 0 || n > 100) return null;
  return Math.round(n);
}

function resolveVolume(remainder: string): PrefixRow[] {
  if (remainder.trim().length === 0) return [];
  const pct = parseVolumePercent(remainder);
  if (pct === null) return [];
  return [localRow(String(pct), `Set volume to ${pct}%`)];
}

function parseSpeed(remainder: string): number | null {
  const n = Number(remainder.trim());
  if (!Number.isFinite(n)) return null;
  if (n < SPEED_MIN || n > SPEED_MAX) return null;
  return n;
}

function resolveSpeed(remainder: string): PrefixRow[] {
  if (remainder.trim().length === 0) return [];
  const speed = parseSpeed(remainder);
  if (speed === null) return [];
  return [localRow(String(speed), `Set playback speed to ${speed}×`)];
}

function parsePitch(remainder: string): number | null {
  const n = Number(remainder.trim());
  if (!Number.isFinite(n)) return null;
  if (n < PITCH_MIN || n > PITCH_MAX) return null;
  return n;
}

function resolvePitch(remainder: string): PrefixRow[] {
  if (remainder.trim().length === 0) return [];
  const pitch = parsePitch(remainder);
  if (pitch === null) return [];
  const sign = pitch > 0 ? "+" : "";
  return [localRow(String(pitch), `Set pitch to ${sign}${pitch} semitones`)];
}

/**
 * The `lab ` command's vocabulary: every audition a single word can name,
 * read off the shared registry so the palette can't drift from the pills,
 * the hotkeys and the overflow menu.
 */
function resolveLabAudition(
  remainder: string,
  ctx: ActionContext
): PrefixRow[] {
  const query = remainder.trim().toLowerCase();
  const { lab } = ctx.player.getSnapshot();
  const settings = heardLab(lab);
  const { targetLufs } = lab;
  return LAB_AUDITIONS.filter((audition) => audition.key.startsWith(query)).map(
    (audition) => {
      const verb = labAuditionOn(settings, audition.key)
        ? "Turn off"
        : "Turn on";
      return localRow(
        audition.key,
        `${verb} ${audition.labelFor({ normaliseTargetLufs: targetLufs })}`
      );
    }
  );
}

function runLabAudition(row: PrefixRow, ctx: ActionContext) {
  if (row.kind !== "local") return;
  const key = row.id as LabAuditionKey;
  const heard = heardLab(ctx.player.getSnapshot().lab);
  ctx.playerActions.setLabBypass(false);
  ctx.playerActions.setAudition(toggleLabAudition(heard, key));
}

/** `mm:ss` (or bare seconds) as whole seconds, or null if unparseable. */
function parseTimecode(remainder: string): number | null {
  const trimmed = remainder.trim();
  if (/^\d+$/.test(trimmed)) return Number(trimmed);
  const match = trimmed.match(/^(\d+):([0-5]?\d)$/);
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

function formatTimecode(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

function resolveSeek(remainder: string, ctx: ActionContext): PrefixRow[] {
  if (remainder.trim().length === 0) return [];
  const seconds = parseTimecode(remainder);
  if (seconds === null) return [];
  const clamped =
    ctx.duration > 0 ? Math.min(seconds, Math.floor(ctx.duration)) : seconds;
  return [localRow(String(clamped), `Seek to ${formatTimecode(clamped)}`)];
}

export const PLAY_TRACK_PREFIX_COMMANDS: PrefixCommand[] = [
  {
    id: "play",
    prefix: "play ",
    group: "Play",
    icon: PlayIcon,
    mode: "async",
    hint: (remainder) => `Play tracks matching “${remainder}”…`,
    description: "Play a track now, replacing the queue",
    emptyLabel: (remainder) => `No tracks matching “${remainder}”`,
    isAvailable: isInProject,
    resolve: resolveTracks,
    run: async (row, ctx) => {
      const items = await playTrackResult(row, ctx.playback);
      if (items) ctx.playerActions.playNow(items);
    },
  },
  {
    id: "queue",
    prefix: "queue ",
    group: "Play",
    icon: PlaylistAdd,
    mode: "async",
    hint: (remainder) => `Queue tracks matching “${remainder}”…`,
    description: "Add a track to the end of the queue",
    emptyLabel: (remainder) => `No tracks matching “${remainder}”`,
    isAvailable: isInProject,
    resolve: resolveTracks,
    run: async (row, ctx) => {
      const items = await playTrackResult(row, ctx.playback);
      if (items) ctx.playerActions.enqueue(items);
    },
  },
  {
    id: "playnext",
    prefix: "playnext ",
    group: "Play",
    icon: CornerDownRight,
    mode: "async",
    hint: (remainder) => `Play next: tracks matching “${remainder}”…`,
    description: "Play a track immediately after the current one",
    emptyLabel: (remainder) => `No tracks matching “${remainder}”`,
    isAvailable: isInProject,
    resolve: resolveTracks,
    run: async (row, ctx) => {
      const items = await playTrackResult(row, ctx.playback);
      if (items) ctx.playerActions.playNext(items);
    },
  },
];

export const PLAYER_CONTROL_PREFIX_COMMANDS: PrefixCommand[] = [
  {
    id: "volume",
    prefix: "volume ",
    group: "Play",
    icon: Volume,
    mode: "sync",
    hint: () => "Set volume to a percentage (0-100)…",
    description: "Set the player's volume to a percentage",
    emptyLabel: (remainder) => `“${remainder}” isn't 0-100`,
    isAvailable: (ctx) => ctx.currentTrack !== null,
    resolve: (remainder) => resolveVolume(remainder),
    run: (row, ctx) => {
      if (row.kind === "local")
        ctx.playerActions.setVolume(Number(row.id) / 100);
    },
  },
  {
    id: "speed",
    prefix: "speed ",
    group: "Play",
    icon: Gauge,
    mode: "sync",
    hint: () => `Set playback speed (${SPEED_MIN}-${SPEED_MAX})…`,
    description: `Change playback speed (${SPEED_MIN}×-${SPEED_MAX}×)`,
    emptyLabel: (remainder) => `“${remainder}” isn't a valid speed`,
    isAvailable: (ctx) => ctx.currentTrack !== null,
    resolve: (remainder) => resolveSpeed(remainder),
    run: (row, ctx) => {
      if (row.kind !== "local") return;
      ctx.playerActions.setLabBypass(false);
      ctx.playerActions.setSpeed(Number(row.id));
    },
  },
  {
    id: "pitch",
    prefix: "pitch ",
    group: "Play",
    icon: ArrowsUpDown,
    mode: "sync",
    hint: () => `Set pitch in semitones (${PITCH_MIN}-${PITCH_MAX})…`,
    description: `Change pitch (${PITCH_MIN} to ${PITCH_MAX} semitones)`,
    emptyLabel: (remainder) => `“${remainder}” isn't a valid pitch`,
    isAvailable: (ctx) => ctx.currentTrack !== null,
    resolve: (remainder) => resolvePitch(remainder),
    run: (row, ctx) => {
      if (row.kind !== "local") return;
      ctx.playerActions.setLabBypass(false);
      ctx.playerActions.setPitch(Number(row.id));
    },
  },
  {
    id: "lab",
    prefix: "lab ",
    group: "Play",
    icon: Flask,
    mode: "sync",
    hint: () => "Toggle a Lab audition…",
    description: "Toggle a Lab audition, such as mono or a device impression",
    emptyLabel: (remainder) => `No audition matching “${remainder}”`,
    isAvailable: (ctx) => ctx.currentTrack !== null,
    resolve: (remainder, ctx) => resolveLabAudition(remainder, ctx),
    run: (row, ctx) => runLabAudition(row, ctx),
  },
  {
    id: "seek",
    prefix: "seek ",
    group: "Play",
    icon: TrackNext,
    mode: "sync",
    hint: () => "Seek to a timecode (mm:ss)…",
    description: "Jump the current track to a timecode (mm:ss)",
    emptyLabel: (remainder) => `“${remainder}” isn't a valid timecode`,
    isAvailable: (ctx) => ctx.currentTrack !== null,
    resolve: (remainder, ctx) => resolveSeek(remainder, ctx),
    run: (row, ctx) => {
      if (row.kind === "local") ctx.playerActions.seek(Number(row.id));
    },
  },
];
