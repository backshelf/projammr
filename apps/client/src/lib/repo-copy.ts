import type { ProjectRepoItem } from "@/components/settings/ProjectReposList";
import { machineHref } from "@/lib/settings/href";
import type { Repo } from "@workspace/api/api";
import { pluralizeCount } from "@workspace/session-diff/format";
import type { Formatters } from "@workspace/ui/lib/formatters";

/** Said in place of a track by a repo whose sets are linked to none. */
const NO_TRACK = "No track linked";

/** The machine a repo was last pushed from. */
export type PushMachine = NonNullable<Repo["lastPushMachine"]>;

/**
 * The part of the last-push line before the machine: "Last push 2h ago", or
 * what a repo nothing reached says.
 */
function lastPushWhen(
  repo: Pick<Repo, "lastPushAt">,
  format: Pick<Formatters, "relative">
): string {
  if (repo.lastPushAt == null) return "Nothing pushed yet.";
  return `Last push ${format.relative(repo.lastPushAt)}`;
}

/**
 * The last-push line in its two parts: the `when` sentence, and the machine
 * that follows it ("from <machine>") when the push named one.
 */
export function lastPushParts(
  repo: Pick<Repo, "lastPushAt" | "lastPushMachine">,
  format: Pick<Formatters, "relative">
): { when: string; machine: PushMachine | null } {
  return {
    when: lastPushWhen(repo, format),
    machine: repo.lastPushAt != null ? repo.lastPushMachine : null,
  };
}

/** "Last push 2h ago from studio-mac", or what a repo nothing reached says. */
function lastPushLine(
  repo: Pick<Repo, "lastPushAt" | "lastPushMachine">,
  format: Pick<Formatters, "relative">
): string {
  const { when, machine } = lastPushParts(repo, format);
  return machine ? `${when} from ${machine.name}` : when;
}

/**
 * Where a machine's row is on the Devices page, only when the machine is the
 * viewer's own and still there: another account's machine has no row they can
 * open, and a removed one has none at all, so both stay plain text (`null`).
 */
export function ownMachineHref(
  machine: Pick<PushMachine, "id" | "userId" | "removed">,
  viewerId: string | null
): string | null {
  return viewerId !== null && machine.userId === viewerId && !machine.removed
    ? machineHref(machine.id)
    : null;
}

/**
 * The repo's storage as one line: what its sets and its samples hold, and what
 * sharing saved when it saved anything ("<size> saved by sharing"). A repo
 * holding nothing yet reads as sets alone at zero.
 */
export function storageLine(
  storage: Repo["storage"],
  format: Pick<Formatters, "bytes">
): string {
  const parts = [
    `Sets ${format.bytes(storage.setBytes, 1)}`,
    `Samples ${format.bytes(storage.sampleBytes, 1)}`,
  ];
  if (storage.sharedBytes > 0) {
    parts.push(`${format.bytes(storage.sharedBytes, 1)} saved by sharing`);
  }
  return parts.join(" · ");
}

/** Combined set, sample, and shared-savings storage across a list of repositories. */
export function combinedRepoStorage(
  repos: readonly Pick<Repo, "storage">[]
): Repo["storage"] {
  return repos.reduce<Repo["storage"]>(
    (acc, repo) => ({
      setBytes: acc.setBytes + repo.storage.setBytes,
      sampleBytes: acc.sampleBytes + repo.storage.sampleBytes,
      sharedBytes: acc.sharedBytes + repo.storage.sharedBytes,
    }),
    { setBytes: 0, sampleBytes: 0, sharedBytes: 0 }
  );
}

/** The samples a list of repositories uses but does not hold, all told. */
export function combinedUnstored(
  repos: readonly Pick<Repo, "unstoredSamples">[]
): Repo["unstoredSamples"] {
  return repos.reduce<Repo["unstoredSamples"]>(
    (acc, { unstoredSamples }) => ({
      count: acc.count + unstoredSamples.count,
      bytes: acc.bytes + unstoredSamples.bytes,
    }),
    { count: 0, bytes: 0 }
  );
}

/**
 * What a download or a restore from here would leave out: "Sets only: 12
 * samples are not stored here", without the "Sets only" once some samples are.
 * Null when the hub holds every one.
 */
export function unstoredLine({
  storage,
  unstoredSamples: { count },
}: Pick<Repo, "storage" | "unstoredSamples">): string | null {
  if (count === 0) return null;
  const line = `${pluralizeCount(count, "sample")} ${count === 1 ? "is" : "are"} not stored here`;
  return storage.sampleBytes === 0 ? `Sets only: ${line}` : line;
}

/** {@link unstoredLine} as a sentence, with what it means for getting a set back. */
export function unstoredNote(
  repo: Pick<Repo, "storage" | "unstoredSamples">
): string | null {
  const line = unstoredLine(repo);
  return (
    line &&
    `${line}, so downloads and restores leave ${repo.unstoredSamples.count === 1 ? "it" : "them"} out.`
  );
}

/** What pushing the samples left behind would take: "About 1.2 GB.", or nothing when dit reported no sizes. */
export const uploadEstimate = (
  { bytes }: Repo["unstoredSamples"],
  format: Pick<Formatters, "bytes">
): string | null => (bytes > 0 ? `About ${format.bytes(bytes, 1)}.` : null);

/**
 * A repo's name without the " Project" Live ends every project folder with.
 */
export const repoTitle = (name: string): string =>
  name.replace(/ Project$/, "") || name;

/** Projects repository records into the row shape `ProjectReposList` renders. */
export function projectRepoItems(
  repos: readonly Pick<
    Repo,
    | "id"
    | "name"
    | "lastPushAt"
    | "lastPushMachine"
    | "storage"
    | "sets"
    | "unstoredSamples"
  >[],
  format: Pick<Formatters, "relative" | "bytes">
): ProjectRepoItem[] {
  return repos.map((repo) => {
    const tracks = [
      ...new Set(repo.sets.flatMap((set) => set.trackTitle ?? [])),
    ];
    return {
      id: repo.id,
      name: repoTitle(repo.name),
      tracks,
      lastPushAt: repo.lastPushAt,
      totalBytes: repo.storage.setBytes + repo.storage.sampleBytes,
      meta: [
        tracks.length > 0 ? tracks.join(", ") : NO_TRACK,
        pluralizeCount(repo.sets.length, "set"),
        lastPushLine(repo, format),
        storageLine(repo.storage, format),
        unstoredLine(repo),
      ]
        .filter((part) => part !== null)
        .join(" · "),
    };
  });
}
