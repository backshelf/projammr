import { hrefFromParsedRoute } from "@/lib/utils";
import type { TrackAudioWithAsset } from "@workspace/api/api";
import type { Formatters } from "@workspace/ui/lib/formatters";

/**
 * What a version row reads off a track audio: how loud it is and when the file
 * was made. `TrackAudioWithAsset` satisfies it.
 */
export type VersionRowAudio = {
  lufs?: number | null;
  asset: DatedAudioFile;
};

type DatedAudioFile = { localFileCreatedAt?: string | null; createdAt: string };

/**
 * When an audio file was made: the date it carries from the DAW where it has
 * one, which is what its maker recognises, else when it reached the app.
 */
export const audioDate = (file: DatedAudioFile) =>
  new Date(file.localFileCreatedAt ?? file.createdAt);

/** How long a file counts as recent enough that the hour tells it apart. */
const RECENT_MS = 7 * 86_400_000;

/**
 * The meta of one version — "−16.3 LUFS · 14 Sept 2026" — as the version menu
 * and the phone sheet both say it. The loudness is missing until the scan has
 * run. A version from the last week carries its time too: several bounces a day
 * is how a mix gets finished.
 */
export function versionRowLine(
  audio: VersionRowAudio,
  format: Formatters,
  now: number = Date.now()
): string {
  const made = audioDate(audio.asset);
  const when =
    now - made.getTime() < RECENT_MS
      ? format.dateTime(made)
      : format.date(made);
  return audio.lufs == null
    ? when
    : `${format.lufs(audio.lufs)} LUFS · ${when}`;
}

/** Newest version first, the order every version list is read in. */
export function byNewest<T extends { version: number }>(
  audios: readonly T[]
): T[] {
  return [...audios].sort((a, b) => b.version - a.version);
}

/** The star's accessible name, which says in words what the filled mark says. */
export function primaryStarLabel(version: number, isPrimary: boolean): string {
  return isPrimary
    ? `v${version} is the primary version`
    : `Make v${version} the primary version`;
}

/** The flag text a duplicate version wears: "same audio as v3". */
export function duplicateFlagLabel(version: number): string {
  return `same audio as v${version}`;
}

/**
 * The version number `duplicateOfId` names, among a track's own audios; null
 * when the id is unset, or names a version outside the given list (a version
 * the caller has not loaded).
 */
export function duplicateOfVersion<T extends { id: number; version: number }>(
  duplicateOfId: number | null | undefined,
  audios: readonly T[]
): number | null {
  if (duplicateOfId == null) return null;
  return audios.find((audio) => audio.id === duplicateOfId)?.version ?? null;
}

/**
 * What removing a version costs, as the sentence a confirm opens with: "Its 6
 * comments will be deleted. ", or nothing for a version nobody commented on.
 */
export function commentsLost({
  commentCount,
}: {
  commentCount: number;
}): string {
  if (commentCount === 0) return "";
  return commentCount === 1
    ? "Its 1 comment will be deleted. "
    : `Its ${commentCount} comments will be deleted. `;
}

type BouncedFrom = NonNullable<TrackAudioWithAsset["bouncedFrom"]>;

/** Commit messages nobody wrote: what bringing a set into dit leaves behind. */
const AUTOMATIC_MESSAGES: ReadonlySet<string> = new Set([
  "Brought into dit",
  "Initial commit",
]);

/**
 * Where a version was bounced from: "from Coast Road.als", with the commit's
 * message when a person wrote one. Null for a version no set recorded.
 */
export function fromSetLabel(
  bouncedFrom: TrackAudioWithAsset["bouncedFrom"] | undefined
): string | null {
  if (!bouncedFrom) return null;
  const message = bouncedFrom.commit?.message;
  return message && !AUTOMATIC_MESSAGES.has(message)
    ? `from ${bouncedFrom.sessionName}, '${message}'`
    : `from ${bouncedFrom.sessionName}`;
}

/** The query that opens the track's Studio history on a session's branch. */
const historyQuery = (
  { sessionId }: BouncedFrom,
  { branch }: NonNullable<BouncedFrom["commit"]>
) =>
  new URLSearchParams({
    studio: "history",
    session: String(sessionId),
    branch,
  });

/** What the set has gained since the version was bounced; null for nothing. */
export function newerCommitsLabel(
  bouncedFrom: TrackAudioWithAsset["bouncedFrom"] | undefined
): string | null {
  const commits = bouncedFrom?.newer?.commits;
  if (!commits) return null;
  return commits === 1
    ? "Set has 1 newer commit since this bounce"
    : `Set has ${commits} newer commits since this bounce`;
}

/** The track's Studio history comparing the bounce with the set's newest commit. */
export function newerCommitsHref(
  bouncedFrom: TrackAudioWithAsset["bouncedFrom"] | undefined,
  { projectId, trackId }: { projectId: number; trackId: number }
): string | null {
  if (!bouncedFrom?.commit || !bouncedFrom.newer) return null;
  const query = historyQuery(bouncedFrom, bouncedFrom.commit);
  query.set("from", String(bouncedFrom.saveId));
  query.set("to", String(bouncedFrom.newer.saveId));
  const track = hrefFromParsedRoute({ kind: "track", trackId }, projectId);
  return `${track}?${query}`;
}

/**
 * The track's Studio/DAW history drawer URL for the commit a version was
 * bounced from, targeting the commit's branch and save; null when no commit
 * recorded the bounce.
 */
export function fromCommitHref(
  bouncedFrom: TrackAudioWithAsset["bouncedFrom"] | undefined,
  { projectId, trackId }: { projectId: number; trackId: number }
): string | null {
  if (!bouncedFrom?.commit) return null;
  const query = historyQuery(bouncedFrom, bouncedFrom.commit);
  query.set("to", String(bouncedFrom.saveId));
  if (bouncedFrom.commit.kind === "checkpoint") query.set("checkpoints", "1");
  const track = hrefFromParsedRoute({ kind: "track", trackId }, projectId);
  return `${track}?${query}`;
}
