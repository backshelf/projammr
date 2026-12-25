import { type ActivityDiffInput, recordActivityDiffs } from "./activity.js";

/** An audio version as the trail names it, by its number and its file. */
export type NamedVersion = { trackId: number; version: number; name: string };

const words = ({ version, name }: Pick<NamedVersion, "version" | "name">) =>
  `v${version} ${name}`;

/**
 * The change an added version is recorded under, `from` null. The project feed
 * leaves these rows out, since its work entries already count the versions
 * each track got.
 */
export const VERSIONS_FIELD = "versions";

/**
 * Records versions a track got or lost, one row per track. Only the versions
 * that moved are named, not the track's whole list: added ones in `to`,
 * removed ones in `from`, the other side null.
 */
export function recordVersions(
  action: "added" | "removed",
  versions: readonly NamedVersion[],
  projectId: number,
  userId: string | null
): Promise<void> {
  const byTrack = new Map<number, string[]>();
  for (const version of versions) {
    byTrack.set(version.trackId, [
      ...(byTrack.get(version.trackId) ?? []),
      words(version),
    ]);
  }
  return recordActivityDiffs(
    [...byTrack].map(([trackId, names]): ActivityDiffInput => {
      const [before, after] =
        action === "added" ? [null, names] : [names, null];
      return {
        projectId,
        entityType: "track",
        entityId: trackId,
        userId,
        before: { [VERSIONS_FIELD]: before },
        after: { [VERSIONS_FIELD]: after },
      };
    })
  );
}

/** One end of a move: the track, and the number the version has on it. */
type MoveEnd = { trackId: number; title: string; version: number };

/** Records a version's move on both tracks, each row naming the other track. */
export function recordVersionMove(
  { from, to, name }: { from: MoveEnd; to: MoveEnd; name: string },
  projectId: number,
  userId: string | null
): Promise<void> {
  const row = { projectId, entityType: "track" as const, userId };
  return recordActivityDiffs([
    {
      ...row,
      entityId: from.trackId,
      before: { versionMovedTo: words({ version: from.version, name }) },
      after: { versionMovedTo: to.title },
    },
    {
      ...row,
      entityId: to.trackId,
      before: { versionMovedFrom: from.title },
      after: { versionMovedFrom: words({ version: to.version, name }) },
    },
  ]);
}
