import "server-only";
import { getCollection } from "@/actions/collections";
import { getCustomFields } from "@/actions/custom-fields";
import { getInstance } from "@/actions/instance";
import { getLabels } from "@/actions/labels";
import { getMe, getMyProjects } from "@/actions/me";
import { getMyNotes, getNote, getTrashedNotes } from "@/actions/notes";
import { getPriorityLevels } from "@/actions/priorities";
import {
  getCollectionSummaries,
  getProject,
  getProjectSamples,
  getProjectToday,
  getProjectTrash,
} from "@/actions/projects";
import { getRelationTypes } from "@/actions/relation-types";
import { getProjectRepos, getRepo } from "@/actions/repos";
import { getSavedViews } from "@/actions/saved-views";
import { getSession, getSessionSummaries } from "@/actions/sessions";
import { getStatuses } from "@/actions/statuses";
import { getTrack, getTrackSummaries } from "@/actions/tracks";
import {
  invalidateCachedInstance,
  readCachedInstance,
} from "@/lib/instance-cache";
import { parseId } from "@/lib/route-pattern";
import { getCachedSession, sessionUser } from "@/lib/session";
import { isActionError } from "@workspace/api/lib/action-result";
import type {
  ActionError,
  CustomField,
  CustomFieldKind,
  Instance,
} from "@workspace/api/api";
import { cookies } from "next/headers";
import { cache } from "react";

/*
 * Request-scoped reads.
 *
 * Server actions cannot be wrapped in `cache` themselves, so the reads that
 * several components on one page all need go through these. Without them the
 * sidebar, the layout, `generateMetadata` and the page each pay for the same
 * fetch.
 */

/** The signed-in caller's projects, preserving `ActionError` so primary views
 *  can distinguish a failed read from an empty studio archive. */
export const cachedMyProjects = cache(getMyProjects);

export const cachedMe = cache(getMe);

export { invalidateCachedInstance };

/** The instance's public facts; cached briefly across requests in production,
 *  invalidated on instance settings/branding writes, and deduplicated per
 *  request so layouts, metadata, and icons share one read. */
export const cachedInstance = cache(
  async (): Promise<Instance | ActionError> => {
    if (process.env.NODE_ENV === "test") return getInstance();
    return readCachedInstance(getInstance);
  }
);

/** Whether the signed-in caller administers this instance — the settings
 *  hub's Instance section and the palette's settings share this one read per
 *  request.
 *  Derived from `cachedMe()`'s own copy of the caller's role rather than a
 *  separate probe, so a failed `/me` reads as "not an admin" rather than
 *  throwing. */
export const cachedIsInstanceAdmin = cache(async () => {
  const me = await cachedMe();
  return isActionError(me) ? false : me.instanceRole === "admin";
});

export const cachedProject = cache(getProject);

export const cachedTrack = cache(getTrack);

export const cachedCollection = cache(getCollection);

export const cachedSession = cache(getSession);

export const cachedRepo = cache(getRepo);

export const cachedProjectRepos = cache(getProjectRepos);

export const cachedCollectionSummaries = cache(getCollectionSummaries);

export const cachedStatuses = cache(getStatuses);

export const cachedLabels = cache(getLabels);

export const cachedPriorityLevels = cache(getPriorityLevels);

export const cachedRelationTypes = cache(getRelationTypes);

export const cachedSavedViews = cache(getSavedViews);

export const cachedProjectToday = cache(getProjectToday);

export const cachedProjectTrash = cache(getProjectTrash);

export const cachedProjectSamples = cache(getProjectSamples);

/**
 * The project's custom fields of `kind`, or every kind's when it is absent:
 * the table, the rail, the create form and the activity feed of one page all
 * read them. A kind with no custom fields (`null`) and a failed read both come
 * back empty, which draws every surface as it is without them.
 */
export const cachedCustomFields = cache(
  async (
    projectId: number,
    kind?: CustomFieldKind | null
  ): Promise<CustomField[]> => {
    if (kind === null) return [];
    const result = await getCustomFields(projectId, kind);
    return isActionError(result) ? [] : result;
  }
);

export const cachedTrackSummaries = cache(getTrackSummaries);

export const cachedSessionSummaries = cache(getSessionSummaries);

export const cachedMyNotes = cache(getMyNotes);

export const cachedNote = cache(getNote);

export const cachedTrashedNotes = cache(getTrashedNotes);

/**
 * What every piece of app shell needs: who is signed in, the projects they can
 * switch to, and which of those is current. The sidebar and the phone's top
 * strip both render from this one request-cached read.
 */
export const cachedShellData = cache(async () => {
  const [session, projectsResult, currentProjectId] = await Promise.all([
    getCachedSession(),
    cachedMyProjects(),
    currentProjectIdCookie(),
  ]);
  const projects = isActionError(projectsResult) ? [] : projectsResult;

  return {
    user: sessionUser(session),
    // The switcher leaves archived projects out, save the one being read.
    projects: projects.filter(
      (project) => !project.archivedAt || project.id === currentProjectId
    ),
    currentProject: projects.find((project) => project.id === currentProjectId),
  };
});

export async function currentProjectIdCookie() {
  const cookieStore = await cookies();
  return parseId(cookieStore.get("currentProject")?.value ?? "") ?? 0;
}
