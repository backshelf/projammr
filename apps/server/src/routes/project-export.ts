import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import type { AuthedEnv } from "../auth.js";
import { getProjectRow } from "../entities/project/queries.js";
import { describer, errors, idParam } from "../lib/http.js";
import { projectExportEntries } from "../lib/project-export.js";
import { contentDisposition } from "../lib/serve-file.js";
import { streamOf } from "../lib/stream.js";
import { zipChunks } from "../lib/zip.js";

const { route } = describer("Projects");

/**
 * A project's catalogue as one download. Mounted under `/projects` behind the
 * gate `mountEntities` puts there, so any member may take a copy.
 */
export function projectExportRoutes(): Hono<AuthedEnv> {
  const app = new Hono<AuthedEnv>({ strict: false });

  app.get(
    "/:id/export",
    route({
      description:
        "Download a project's catalogue as a zip, archived items included: " +
        "`project.json` with every track, collection (with its running " +
        "order), set, status, priority level, label and custom field; " +
        "`tracks.csv`, `collections.csv`, `running-orders.csv` and " +
        "`sets.csv`; and each track's lyrics and notes as Markdown under " +
        "`Lyrics/` and `Notes/`. It holds no audio, set files, samples, " +
        "images or comments.",
      responses: {
        200: {
          description: "The zip",
          content: {
            "application/zip": { schema: { type: "string", format: "binary" } },
          },
        },
        ...errors(400, 404, 429),
      },
    }),
    idParam(),
    async (c) => {
      const project = await getProjectRow(c.req.valid("param").id);
      if (!project) {
        throw new HTTPException(404, { message: "Project not found" });
      }
      const entries = await projectExportEntries(project, c.get("user").id);
      return c.body(streamOf(zipChunks(entries)), 200, {
        "Content-Type": "application/zip",
        "Content-Disposition": contentDisposition(
          "attachment",
          `${project.name}.zip`
        ),
      });
    }
  );

  return app;
}
