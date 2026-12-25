import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import type { AuthedEnv } from "../../auth.js";
import { activityWithUserSchema } from "../../db/queries/activity.js";
import {
  activityQuerySchema,
  getProjectActivity,
} from "../../db/queries/activity-feed.js";
import {
  booleanQueryParam,
  paginationQuerySchema,
} from "../../db/queries/pagination.js";
import {
  feedQuerySchema,
  getProjectFeed,
  projectFeedSchema,
} from "../../db/queries/project-feed.js";
import {
  getNewVersions,
  newVersionsSchema,
} from "../../db/queries/track-audios.js";
import { epochDate } from "../../db/schema/sessions.js";
import {
  getProjectSaves,
  getSaveHeatmap,
  heatmapDaySchema,
  projectSaveSchema,
} from "../../db/queries/saves.js";
import {
  ALL_SEARCH_TYPES,
  DEFAULT_SEARCH_LIMIT,
  MAX_SEARCH_LIMIT,
  MAX_SEARCH_QUERY_LENGTH,
  searchProject,
  searchResultSchema,
  type SearchType,
} from "../../db/queries/search.js";
import {
  getProjectSamples,
  getSessionsBySample,
  sampleSessionSchema,
  sampleUsageSchema,
} from "../../db/queries/session-samples.js";
import {
  projectScope,
  partsOf,
  storageParts,
  reportFor,
} from "../../db/queries/storage-usage.js";
import { projectSchema } from "../../db/schema/projects.js";
import { dawIdSchema } from "../../db/schema/sessions.js";
import { projectStorageReportSchema } from "../../db/schema/storage-usage.js";
import {
  describer,
  errors,
  idParam,
  json,
  respond,
  validator,
} from "../../lib/http.js";
import { isSupportedTimeZone } from "../../lib/timezone.js";
import { requireRole } from "../../middleware/authorize-project.js";
import { logArchives } from "../../routes/activity-log.js";
import {
  ditCandidateSchema,
  getDitCandidates,
  getProjectPlugins,
  getSessionDaws,
  getSessionsByDevice,
  getSessionsInProject,
  pluginSessionSchema,
  pluginUsageSchema,
  projectSessionSchema,
  sessionDawSchema,
} from "../session/queries.js";
import { entityTag } from "../shared.js";
import { getPlayableVersions } from "../../db/queries/track-audios.js";
import {
  getPlayableTracks,
  MAX_PLAYABLE,
  playableTracksQuerySchema,
  playableTracksSchema,
  playableVersionsQuerySchema,
  playableVersionsSchema,
} from "../track/playable.js";
import { getProjectArtists } from "../track/queries.js";
import { project } from "./index.js";
import jobsRoutes from "./jobs-routes.js";
import membersRoutes from "./members-routes.js";
import trashRoutes from "./trash-routes.js";
import metadataRoutes from "./metadata-routes.js";
import {
  getProjectCounts,
  getProjectSetup,
  getProjectToday,
  projectCountsSchema,
  projectSetupSchema,
  projectTodaySchema,
  setProjectArchived,
} from "./queries.js";

const { describe, route } = describer(entityTag(project));

const app = new Hono<AuthedEnv>();

const searchResultsSchema = z.array(searchResultSchema);
const activitySchema = z.array(activityWithUserSchema);
const projectSessionsSchema = z.array(projectSessionSchema);
const projectSessionsQuerySchema = paginationQuerySchema.pick({
  page: true,
  pageSize: true,
});

const searchQuerySchema = z.object({
  q: z.string().trim().max(MAX_SEARCH_QUERY_LENGTH).default(""),
  types: z
    .string()
    .optional()
    .transform((raw): SearchType[] => {
      if (!raw) return ALL_SEARCH_TYPES;
      return raw
        .split(",")
        .map((t) => t.trim())
        .filter((t): t is SearchType =>
          (ALL_SEARCH_TYPES as string[]).includes(t)
        );
    }),
  // A caller asking for more than the search gives (the palette's result cap
  // is the viewer's to set) gets the most it gives, not an error.
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .default(DEFAULT_SEARCH_LIMIT)
    .transform((limit) => Math.min(limit, MAX_SEARCH_LIMIT)),
});

app.get(
  "/:id/search",
  describe(
    "Search a project across collections, tracks (including artists, labels, notes, and linked lyrics), " +
      "sessions, repositories, commits, plugins, samples, comments, and assets. Uses hybrid tokenized " +
      "substring and pg_trgm word-similarity matching, ranked live-first by group priority and relevance.",
    {
      schema: searchResultsSchema,
      description: "Search results fetched successfully",
    },
    400
  ),
  idParam(),
  validator("query", searchQuerySchema),
  async (c) => {
    const { q, types, limit } = c.req.valid("query");
    if (!q) return respond(c, searchResultsSchema, []);
    return respond(
      c,
      searchResultsSchema,
      await searchProject(c.req.valid("param").id, q, types, limit)
    );
  }
);

const heatmapSchema = z.array(heatmapDaySchema);

/** The saves filters shared by the heatmap and the project's saves feed. */
const saveFiltersQuerySchema = z.object({
  trackId: z.coerce.number().int().positive().optional(),
  collectionId: z.coerce.number().int().positive().optional(),
  labelId: z.coerce.number().int().positive().optional(),
  daw: dawIdSchema.optional(),
});

const heatmapQuerySchema = saveFiltersQuerySchema.extend({
  from: z.coerce.number().int(),
  to: z.coerce.number().int(),
  tz: z.string().default("UTC"),
});

app.get(
  "/:id/heatmap",
  describe(
    "Session-save activity in a project, by day. Bucketed by local " +
      "calendar day in the caller's IANA time zone. `from`/`to` are epoch " +
      "milliseconds. `trackId`, `collectionId`, `labelId` and `daw` each " +
      "narrow which sessions are counted, and combine.",
    { schema: heatmapSchema, description: "Heatmap fetched successfully" },
    400
  ),
  idParam(),
  validator("query", heatmapQuerySchema),
  async (c) => {
    const { from, to, tz, ...filters } = c.req.valid("query");
    if (!isSupportedTimeZone(tz)) {
      throw new HTTPException(400, { message: `Unknown time zone: ${tz}` });
    }

    const rows = await getSaveHeatmap(
      { kind: "project", projectId: c.req.valid("param").id, ...filters },
      { from: new Date(from), to: new Date(to), tz }
    );

    return respond(c, heatmapSchema, rows);
  }
);

const DEFAULT_PROJECT_SAVES_LIMIT = 10;
const MAX_PROJECT_SAVES_LIMIT = 100;

const projectSavesSchema = z.array(projectSaveSchema);

const projectSavesQuerySchema = saveFiltersQuerySchema.extend({
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_PROJECT_SAVES_LIMIT)
    .default(DEFAULT_PROJECT_SAVES_LIMIT),
  day: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "day must be YYYY-MM-DD")
    .optional(),
  tz: z.string().default("UTC"),
  /** Include full `meta` and `previousMeta` JSONB blobs; defaults to `true`. */
  includeMeta: booleanQueryParam,
});

app.get(
  "/:id/saves",
  describe(
    "A project's saves, newest first. Each carries server-computed summary " +
      "diff `chips`, and by default includes `meta` and `previousMeta` (pass " +
      "`includeMeta=false` to omit both JSONB blobs). `day` (`YYYY-MM-DD`, " +
      "read in `tz`) narrows to one local calendar day; without it, the " +
      "answer is simply the most recent saves. `trackId`, `collectionId`, " +
      "`labelId` and `daw` narrow which sessions are counted, matching the " +
      "heatmap.",
    {
      schema: projectSavesSchema,
      description: "Saves fetched successfully",
    },
    400
  ),
  idParam(),
  validator("query", projectSavesQuerySchema),
  async (c) => {
    const { limit, day, tz, includeMeta, ...filters } = c.req.valid("query");
    if (!isSupportedTimeZone(tz)) {
      throw new HTTPException(400, { message: `Unknown time zone: ${tz}` });
    }

    const { saves } = await getProjectSaves(c.req.valid("param").id, {
      limit,
      day,
      tz,
      includeMeta: includeMeta ?? true,
      ...filters,
    });

    return respond(c, projectSavesSchema, saves);
  }
);

const sessionDawsSchema = z.array(sessionDawSchema);

app.get(
  "/:id/sessions/daws",
  describe(
    "Every DAW the project's sessions are tagged with: dit's DAW module id " +
      "and, where known, its display name. Feeds the sessions table's DAW " +
      "filter and the manual session form's suggestions.",
    { schema: sessionDawsSchema, description: "DAWs fetched successfully" },
    400
  ),
  idParam(),
  async (c) =>
    respond(c, sessionDawsSchema, await getSessionDaws(c.req.valid("param").id))
);

const ditCandidatesSchema = z.object({ sessions: z.array(ditCandidateSchema) });

app.get(
  "/:id/sessions/dit-candidates",
  describe(
    "List the sessions a dit set on disk can be bound to. These are the " +
      "project's Ableton sessions that no dit repo holds, each with its " +
      "track, the path and machine it was last scanned at, every " +
      "fingerprint it has recorded and its newest save's time. The dit " +
      "backfill matches the sets it finds against these before it binds " +
      "one to a session.",
    {
      schema: ditCandidatesSchema,
      description: "Candidates fetched successfully",
    },
    400
  ),
  idParam(),
  async (c) =>
    respond(c, ditCandidatesSchema, {
      sessions: await getDitCandidates(c.req.valid("param").id),
    })
);

const projectArtistsSchema = z.array(z.string());

app.get(
  "/:id/tracks/artists",
  describe(
    "Every artist credited on the project's tracks. Archived tracks " +
      "count too, and the most credited come first. Feeds a track's " +
      "artist picker.",
    {
      schema: projectArtistsSchema,
      description: "Artists fetched successfully",
    },
    400
  ),
  idParam(),
  async (c) =>
    respond(
      c,
      projectArtistsSchema,
      await getProjectArtists(c.req.valid("param").id)
    )
);

app.get(
  "/:id/tracks/playable",
  describe(
    "One audio per track to play, in a listing's order. Takes the " +
      "paginated list's filters, sort and grouping, or `ids` for the tracks " +
      "named, in the order given. Tracks with no audio are left out. A long " +
      `listing answers ${MAX_PLAYABLE} tracks around \`from\`, the track to ` +
      "start at.",
    {
      schema: playableTracksSchema,
      description: "Playable audios fetched successfully",
    },
    400
  ),
  idParam(),
  validator("query", playableTracksQuerySchema),
  async (c) =>
    respond(
      c,
      playableTracksSchema,
      await getPlayableTracks(c.req.valid("param").id, c.req.valid("query"))
    )
);

app.get(
  "/:id/audios/playable",
  describe(
    "Versions of the project's tracks by id, to play. One that has been " +
      "removed is left out, which is how a kept queue learns it is gone.",
    {
      schema: playableVersionsSchema,
      description: "Playable versions fetched successfully",
    },
    400
  ),
  idParam(),
  validator("query", playableVersionsQuerySchema),
  async (c) =>
    respond(
      c,
      playableVersionsSchema,
      await getPlayableVersions(
        c.req.valid("param").id,
        c.req.valid("query").ids
      )
    )
);

for (const [verb, archived] of [
  ["archive", true],
  ["unarchive", false],
] as const) {
  app.post(
    `/:id/${verb}`,
    describe(
      archived
        ? "Archive a project: it leaves its members' project lists and is " +
            "otherwise unchanged. Requires owner."
        : "Bring an archived project back to its members' project lists. " +
            "Requires owner.",
      {
        schema: projectSchema,
        description: `Project ${verb}d`,
      },
      400,
      403,
      404
    ),
    idParam(),
    requireRole("owner"),
    async (c) => {
      const { id } = c.req.valid("param");
      const { project: row, changed } = await setProjectArchived(id, archived);
      if (changed) await logArchives(c, "project", id, [id], `${verb}d`);
      return respond(c, projectSchema, row);
    }
  );
}

app.get(
  "/:id/counts",
  describe(
    "Summary totals for a project: active tracks, archived tracks and " +
      "collections, active sessions, unassigned DAW sets, and missing " +
      "samples. Feeds the project home page, track and collection lists, and " +
      "sidebar.",
    {
      schema: projectCountsSchema,
      description: "Counts fetched successfully",
    },
    400
  ),
  idParam(),
  async (c) =>
    respond(
      c,
      projectCountsSchema,
      await getProjectCounts(c.req.valid("param").id)
    )
);

app.get(
  "/:id/setup",
  describe(
    "How far a project has got with its first steps: whether it has audio " +
      "to listen to, a save from dit, and a second member or a pending " +
      "invite. Feeds the project home page.",
    { schema: projectSetupSchema, description: "Setup fetched successfully" },
    400
  ),
  idParam(),
  async (c) =>
    respond(
      c,
      projectSetupSchema,
      await getProjectSetup(c.req.valid("param").id)
    )
);

app.get(
  "/:id/today",
  describe(
    "What the project home page shows the caller. New audio versions (a " +
      "row a track), saves and other people's comments since their last " +
      "visit, or within the project's window on a first one; what was " +
      "worked on last; and the live tracks gone quiet. Reading it is not a " +
      "visit: `PUT /me/visits/{projectId}` is.",
    { schema: projectTodaySchema, description: "Today fetched successfully" },
    400
  ),
  idParam(),
  async (c) =>
    respond(
      c,
      projectTodaySchema,
      await getProjectToday(c.req.valid("param").id, c.get("user").id)
    )
);

const MAX_NEW_VERSIONS = 200;
const newVersionsListSchema = z.array(newVersionsSchema);

app.get(
  "/:id/new-versions",
  describe(
    "The live tracks given an audio version at or after `since` (epoch " +
      "milliseconds), a row each with the newest of them, latest first. The " +
      `whole of what \`/today\` lists the start of, up to ${MAX_NEW_VERSIONS}.`,
    {
      schema: newVersionsListSchema,
      description: "New versions fetched successfully",
    },
    400
  ),
  idParam(),
  validator("query", z.object({ since: epochDate })),
  async (c) => {
    const { rows } = await getNewVersions(
      c.req.valid("param").id,
      c.req.valid("query").since,
      MAX_NEW_VERSIONS
    );
    return respond(c, newVersionsListSchema, rows);
  }
);

const pluginsSchema = z.array(pluginUsageSchema);

app.get(
  "/:id/plugins",
  describe(
    "Every device and plugin a project's sessions use. Named by a " +
      "session's structure, most widely used first. A DAW's own built-in devices are " +
      "counted alongside third-party plugins.",
    { schema: pluginsSchema, description: "Plugins fetched successfully" },
    400
  ),
  idParam(),
  async (c) =>
    respond(c, pluginsSchema, await getProjectPlugins(c.req.valid("param").id))
);

const pluginSessionsSchema = z.array(pluginSessionSchema);

const pluginSessionsQuerySchema = z.object({
  device: z.string().min(1),
});

app.get(
  "/:id/plugins/sessions",
  describe(
    "The sessions in a project that use one device. Every session whose " +
      "structure names it, most recently saved first, with the tracks that " +
      "carry it. A device no " +
      "session carries answers an empty list rather than 404.",
    {
      schema: pluginSessionsSchema,
      description: "Sessions fetched successfully",
    },
    400
  ),
  idParam(),
  validator("query", pluginSessionsQuerySchema),
  async (c) =>
    respond(
      c,
      pluginSessionsSchema,
      await getSessionsByDevice(
        c.req.valid("param").id,
        c.req.valid("query").device
      )
    )
);

const samplesSchema = z.array(sampleUsageSchema);

app.get(
  "/:id/samples",
  describe(
    "Every sample path a project's sessions reference. Grouped by path, most " +
      "widely shared first, with the ids of the sessions that reference each " +
      "and whether any of them reports the file missing.",
    { schema: samplesSchema, description: "Samples fetched successfully" },
    400
  ),
  idParam(),
  async (c) =>
    respond(c, samplesSchema, await getProjectSamples(c.req.valid("param").id))
);

const sampleSessionsSchema = z.array(sampleSessionSchema);

const sampleSessionsQuerySchema = z.object({
  path: z.string().min(1),
});

app.get(
  "/:id/samples/sessions",
  describe(
    "The sessions in a project that reference one sample path. Most " +
      "recently saved first, with each session's status for the path. A path " +
      "no session carries answers an empty list rather than 404.",
    {
      schema: sampleSessionsSchema,
      description: "Sessions fetched successfully",
    },
    400
  ),
  idParam(),
  validator("query", sampleSessionsQuerySchema),
  async (c) =>
    respond(
      c,
      sampleSessionsSchema,
      await getSessionsBySample(
        c.req.valid("param").id,
        c.req.valid("query").path
      )
    )
);

app.get(
  "/:id/activity",
  describe(
    "Recent activity in a project, newest first. Pass `entityType` + " +
      "`entityId` to scope it to one entity.",
    { schema: activitySchema, description: "Activity fetched successfully" },
    400
  ),
  idParam(),
  validator("query", activityQuerySchema),
  async (c) =>
    respond(
      c,
      activitySchema,
      await getProjectActivity(c.req.valid("param").id, c.req.valid("query"))
    )
);

app.get(
  "/:id/feed",
  describe(
    "What happened in a project, newest first, as a person reads it: the " +
      "activity with each day's saves and new audio versions on a track as " +
      "one entry. `names` says what the ids in `changes` are called. Pass " +
      "`entityType` + `entityId` for one entity, `kind` for one kind of " +
      "entry, and `next` back as `before` for the page before.",
    { schema: projectFeedSchema, description: "Feed fetched successfully" },
    400
  ),
  idParam(),
  validator("query", feedQuerySchema),
  async (c) => {
    const query = c.req.valid("query");
    if (!isSupportedTimeZone(query.tz)) {
      throw new HTTPException(400, {
        message: `Unknown time zone: ${query.tz}`,
      });
    }
    return respond(
      c,
      projectFeedSchema,
      await getProjectFeed(c.req.valid("param").id, c.get("user").id, query)
    );
  }
);

app.get(
  "/:id/storage",
  describe(
    "How much storage a project is using, what that is made of (audio, " +
      "attachments, images and repositories), and the cap it is measured " +
      "against, where the instance sets one.",
    { schema: projectStorageReportSchema, description: "Storage usage" },
    400
  ),
  idParam(),
  async (c) => {
    const { id } = c.req.valid("param");
    return respond(c, projectStorageReportSchema, {
      ...(await reportFor(projectScope(id))),
      parts: partsOf(await storageParts(id), id),
    });
  }
);

app.get(
  "/:id/sessions",
  route({
    description:
      "Get sessions in a project. Deprecated: use GET /api/projects/{id}/sessions/paginated instead.",
    deprecated: true,
    responses: {
      200: json(projectSessionsSchema, "Sessions fetched successfully"),
      ...errors(400),
    },
  }),
  idParam(),
  validator("query", projectSessionsQuerySchema),
  async (c) => {
    const { id } = c.req.valid("param");
    const { page, pageSize } = c.req.valid("query");
    c.header("Deprecation", "true");
    c.header(
      "Link",
      `</api/projects/${id}/sessions/paginated>; rel="successor-version"`
    );
    return respond(
      c,
      projectSessionsSchema,
      await getSessionsInProject(id, { page, pageSize })
    );
  }
);

app.route("/", metadataRoutes);
app.route("/", jobsRoutes);
app.route("/", membersRoutes);
app.route("/", trashRoutes);

export default app;
