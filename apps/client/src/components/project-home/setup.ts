import type {
  ActionError,
  ProjectCounts,
  ProjectSetup,
} from "@workspace/api/api";
import { isActionError } from "@workspace/api/lib/action-result";

/**
 * Whether a project has zero collections, zero tracks (live or archived), and
 * zero sessions. Returns `false` if any read failed so an API error never
 * hides real project activity behind onboarding UI.
 */
export function isProjectEmpty({
  collections,
  counts,
}: {
  collections: readonly unknown[] | ActionError;
  counts: ProjectCounts | ActionError;
}): boolean {
  if (isActionError(collections) || isActionError(counts)) {
    return false;
  }

  return (
    collections.length === 0 &&
    counts.activeTracks === 0 &&
    counts.archivedTracks === 0 &&
    counts.activeSessions === 0
  );
}

const NOTHING_DONE: ProjectSetup = {
  hasAudio: false,
  hasSaves: false,
  hasCompany: false,
};

/**
 * What the Get started list has to say, or null when it has nothing to: every
 * step done, or put away by the viewer. An empty project always shows it, since
 * it is all there is on the page. A read that failed counts as nothing done
 * there, and as nothing to say on a project with work in it.
 */
export function stepsToShow({
  setup,
  empty,
  canEdit,
  canInvite,
  wanted,
}: {
  setup: ProjectSetup | ActionError;
  empty: boolean;
  canEdit: boolean;
  canInvite: boolean;
  /** The viewer's `pages.getStarted`. */
  wanted: boolean;
}): ProjectSetup | null {
  if (empty) return isActionError(setup) ? NOTHING_DONE : setup;
  if (!canEdit || !wanted || isActionError(setup)) return null;

  const done =
    setup.hasAudio && setup.hasSaves && (setup.hasCompany || !canInvite);
  return done ? null : setup;
}
