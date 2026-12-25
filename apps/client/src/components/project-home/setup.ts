import { type PageSection, shownSections } from "@/lib/policies/shell";
import type {
  ActionError,
  ProjectCounts,
  ProjectSetup,
  ProjectToday,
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

/** The sections that say what has been going on, and what waits on someone. */
export const NEWS_SECTIONS = [
  "new",
  "feedback",
  "continue",
  "activity",
] as const;

/** How many tracks and sets have been worked on once a project is under way. */
const UNDER_WAY = 3;

/**
 * Whether the Get started steps go above what is new. They do while a project
 * has little in it; in one that is under way, a step nobody has taken (a band
 * that never uses dit) matters less than what happened since last time.
 */
export function stepsLead({
  empty,
  today,
}: {
  empty: boolean;
  today: Pick<ProjectToday, "recentWork"> | ActionError;
}): boolean {
  return empty || isActionError(today) || today.recentWork.length < UNDER_WAY;
}

/**
 * A section list cut after its first run of {@link NEWS_SECTIONS}, wherever the
 * viewer has put them. All of it is in the second part when it shows none.
 */
export function splitAfterNews<Id extends string>(
  order: readonly PageSection<Id>[]
): [PageSection<Id>[], PageSection<Id>[]] {
  const isNews = ({ id }: PageSection<Id>) =>
    NEWS_SECTIONS.some((news) => news === id);
  const shown = shownSections(order);
  const start = shown.findIndex(isNews);
  if (start === -1) return [[], shown];
  const length = shown.slice(start).findIndex((section) => !isNews(section));
  const end = length === -1 ? shown.length : start + length;
  return [shown.slice(0, end), shown.slice(end)];
}
