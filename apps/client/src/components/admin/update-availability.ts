export type ReleaseCheckStatus = "disabled" | "loading" | "error" | "ready";

/** What the About pane's update line shows, derived from the instance's own
 *  `updateCheck` flag and the release tag fetched in the browser. `checked:
 *  false` means the instance turned the check off — the pane renders nothing
 *  about updates, and nothing is fetched to produce this value either. */
export type UpdateAvailability =
  | { checked: false }
  | { checked: true; state: "loading"; available: false }
  | { checked: true; state: "unavailable"; available: false }
  | { checked: true; state: "up-to-date"; available: false }
  | { checked: true; state: "available"; available: true; latest: string };

type ParsedSemver = {
  major: number;
  minor: number;
  patch: number;
  prerelease: string | null;
};

const SEMVER_RE = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+.*)?$/;

function parseSemver(tag: string): ParsedSemver | null {
  const match = SEMVER_RE.exec(tag.trim());
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ?? null,
  };
}

/** True when `candidate` is strictly newer than `current` by semver ordering. */
function isNewerSemver(candidate: string, current: string): boolean {
  const a = parseSemver(candidate);
  const b = parseSemver(current);
  if (!a || !b) {
    return candidate.replace(/^v/, "") !== current.replace(/^v/, "");
  }
  if (a.major !== b.major) return a.major > b.major;
  if (a.minor !== b.minor) return a.minor > b.minor;
  if (a.patch !== b.patch) return a.patch > b.patch;
  // A stable release is newer than a pre-release of the same core version.
  if (a.prerelease === null && b.prerelease !== null) return true;
  if (a.prerelease !== null && b.prerelease === null) return false;
  if (a.prerelease !== null && b.prerelease !== null) {
    return a.prerelease > b.prerelease;
  }
  return false;
}

export function updateAvailability(
  updateCheck: boolean,
  version: string,
  latestTag: string | null,
  status?: ReleaseCheckStatus
): UpdateAvailability {
  if (!updateCheck || status === "disabled") return { checked: false };
  if (status === "loading") {
    return { checked: true, state: "loading", available: false };
  }
  if (status === "error" || latestTag == null) {
    return { checked: true, state: "unavailable", available: false };
  }
  if (!isNewerSemver(latestTag, version)) {
    return { checked: true, state: "up-to-date", available: false };
  }
  return {
    checked: true,
    state: "available",
    available: true,
    latest: latestTag,
  };
}
