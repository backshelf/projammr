import "server-only";
import {
  getCollectionsPageForProject,
  getCollectionSummaries,
  getProjectCounts,
  getSessionDaws,
} from "@/actions/projects";
import { getMachines, getSessionsPageForProject } from "@/actions/sessions";
import { getTracksPageForProject, getTrackSummaries } from "@/actions/tracks";
import { pageQueryOf as collectionPageQueryOf } from "@/entities/collection/api";
import { pageQueryOf as sessionPageQueryOf } from "@/entities/session/api";
import type { EntityTableScope } from "@/entities/table-types";
import { pageQueryOf as trackPageQueryOf } from "@/entities/track/api";
import type { ParsedRoute } from "@/lib/route-parser";
import {
  serializeVisibility,
  TABLE_PARAM,
  type TableSearchParams,
} from "@/lib/table-params";
import type { TableEntityKind, TracksPageQuery } from "@workspace/api/api";
import { isActionError } from "@workspace/api/lib/action-result";
import type { SettingsValues } from "@workspace/settings";

/**
 * The server action that loads one page of each kind's list. Type-only, so the
 * actions stay out of callers' runtime imports.
 */
export type PageLoader = {
  track: typeof getTracksPageForProject;
  session: typeof getSessionsPageForProject;
  collection: typeof getCollectionsPageForProject;
};

function buildDefaultQuery(
  columns: Record<string, boolean>,
  sort: string,
  grouping: string
): string {
  const params = new URLSearchParams();
  const visibility = serializeVisibility(columns);
  if (visibility) params.set(TABLE_PARAM.visibility, visibility);
  if (sort) params.set(TABLE_PARAM.sort, sort);
  if (grouping) params.set(TABLE_PARAM.grouping, grouping);
  return params.toString();
}

/** What a kind's list page needs beyond what its entity module already says. */
export type EntityListConfig<K extends TableEntityKind> = {
  kind: K;
  /** "Every DAW session in": the page appends the project name and the count. */
  ledeOpening: string;
  /**
   * Loads the page, forwarding the query params this kind's server filters
   * read. `archived` is the archived scope the page is in; a kind without an
   * archived axis ignores it. `pageSize` is the caller's resolved
   * `tables.rowsPerLoad`.
   */
  loadPage: (
    projectId: number,
    query: TableSearchParams,
    archived?: TracksPageQuery["archived"],
    pageSize?: number
  ) => ReturnType<PageLoader[K]>;
  /**
   * How many rows the live list holds with no search or filter, in the
   * archived scope it is in; `undefined` when that cannot be read.
   */
  total: (
    projectId: number,
    archived?: TracksPageQuery["archived"]
  ) => Promise<number | undefined>;
  /** Loads the lists the kind's table offers in its pickers. */
  loadScope: (projectId: number) => Promise<EntityTableScope[K]>;
  /**
   * This kind's default URL query and display mode derived from the viewer's
   * effective settings.
   */
  defaultQuery: (values: SettingsValues) => {
    query: string;
    view: "list" | "board";
  };
  /** Whether the kind's table and board use project relation types. */
  hasRelations?: boolean;
  /**
   * Set only on a kind whose rows can be archived; its presence gives the kind
   * an archived list page. `route` is that page, and `count` the number of
   * archived rows in a project (0 when the count cannot be loaded).
   */
  archived?: {
    route: ParsedRoute;
    count: (projectId: number) => Promise<number>;
  };
};

const collectionList: EntityListConfig<"collection"> = {
  kind: "collection",
  ledeOpening: "Every release and grouping in",
  loadPage: (projectId, query, _archived, pageSize) =>
    getCollectionsPageForProject(projectId, {
      ...collectionPageQueryOf(query),
      page: 1,
      pageSize,
    }),
  total: async (projectId) => {
    const collections = await getCollectionSummaries(projectId);
    return isActionError(collections) ? undefined : collections.length;
  },
  loadScope: async () => ({}),
  defaultQuery: (values) => ({
    query: buildDefaultQuery(
      values["tables.collectionColumns"],
      values["tables.collectionSort"],
      values["tables.collectionGrouping"]
    ),
    view: values["tables.collectionView"],
  }),
};

const sessionList: EntityListConfig<"session"> = {
  kind: "session",
  ledeOpening: "Every DAW session in",
  loadPage: (projectId, query, _archived, pageSize) =>
    getSessionsPageForProject(projectId, {
      ...sessionPageQueryOf(query),
      page: 1,
      pageSize,
    }),
  total: async (projectId) => {
    const counts = await getProjectCounts(projectId);
    return isActionError(counts) ? undefined : counts.activeSessions;
  },
  loadScope: async (projectId) => {
    const [tracks, daws, machines] = await Promise.all([
      getTrackSummaries(projectId),
      getSessionDaws(projectId),
      getMachines(),
    ]);
    return {
      tracks: isActionError(tracks)
        ? []
        : tracks.map((t) =>
            t.archivedAt ? { ...t, title: `${t.title} (archived)` } : t
          ),
      daws: isActionError(daws) ? [] : daws,
      machines,
    };
  },
  defaultQuery: (values) => ({
    query: buildDefaultQuery(
      values["tables.sessionColumns"],
      values["tables.sessionSort"],
      values["tables.sessionGrouping"]
    ),
    view: "list",
  }),
};

const trackList: EntityListConfig<"track"> = {
  kind: "track",
  ledeOpening: "Every track in",
  hasRelations: true,
  loadPage: (projectId, query, archived, pageSize) =>
    getTracksPageForProject(projectId, {
      ...trackPageQueryOf(query),
      // The route's own archived scope (set for the archived route only)
      // wins; otherwise `pageQueryOf`'s own read of `query.archived` stands.
      ...(archived ? { archived } : {}),
      page: 1,
      pageSize,
    }),
  total: async (projectId, archived) => {
    const counts = await getProjectCounts(projectId);
    if (isActionError(counts)) return undefined;
    if (archived === "only") return counts.archivedTracks;
    return archived === "include"
      ? counts.activeTracks + counts.archivedTracks
      : counts.activeTracks;
  },
  loadScope: async (projectId) => {
    const collections = await getCollectionSummaries(projectId);
    return { collections: isActionError(collections) ? [] : collections };
  },
  defaultQuery: (values) => ({
    query: buildDefaultQuery(
      values["tables.trackColumns"],
      values["tables.trackSort"],
      values["tables.trackGrouping"]
    ),
    view: values["tables.trackView"],
  }),
  archived: {
    route: { kind: "track-archived" },
    count: async (projectId) => {
      const counts = await getProjectCounts(projectId);
      return isActionError(counts) ? 0 : counts.archivedTracks;
    },
  },
};

/** Every kind's list page config; `EntityList` renders any of them. */
export const ENTITY_LISTS: { [K in TableEntityKind]: EntityListConfig<K> } = {
  collection: collectionList,
  session: sessionList,
  track: trackList,
};
