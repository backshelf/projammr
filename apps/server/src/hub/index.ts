import { Hono } from "hono";
import type { RequestIdVariables } from "hono/request-id";
import type { AuthType } from "../auth.js";
import { authenticated } from "../middleware/authenticated.js";
import { authorizeProject } from "../middleware/authorize-project.js";
import { packBodyLimit } from "../middleware/body-limit.js";
import { rateLimit } from "../middleware/rate-limit.js";
import { hubCommitRoutes } from "./commits.js";
import { hubHistoryRoutes } from "./history.js";
import { hubLimitsRoutes } from "./limits.js";
import { hubObjectRoutes } from "./objects.js";
import { ditProtocolVersion } from "./protocol.js";
import { resolveHubCommitRoute, resolveHubRepoRoute } from "./queries.js";
import { hubRepoRoutes } from "./repos.js";

/**
 * The generic dit HTTP hub protocol sub-app, mounted at `/api/dit/v1`.
 *
 * Every response carries `X-Dit-Protocol-Version: 1`, and requests declaring an
 * unsupported protocol version are rejected with `426 Upgrade Required`.
 * Projammr-specific binding and product endpoints remain under `/api/*`.
 */
export function hubRoutes(): Hono<{
  Variables: AuthType & RequestIdVariables;
}> {
  const app = new Hono<{ Variables: AuthType & RequestIdVariables }>({
    strict: false,
  });

  app.use("*", ditProtocolVersion);
  app.use("*", authenticated);

  app.route("/", hubLimitsRoutes());

  app.use(
    "/repos/*",
    authorizeProject(resolveHubRepoRoute, (c) =>
      // A fetch only reads the objects a repo holds, so a viewer may send them.
      // Every other path falls back to the method map, so a write still needs an
      // editor.
      c.req.method === "POST" && c.req.path.endsWith("/objects/fetch")
        ? "viewer"
        : undefined
    )
  );
  // The pack's length is checked after the project gate, so a caller outside
  // the project is answered 404 before any byte is read.
  app.on("POST", "/repos/:id/objects", packBodyLimit);
  app.on("POST", "/repos/:id/objects", rateLimit("repo-objects"));
  app.on("POST", "/repos/:id/objects/fetch", rateLimit("repo-archive"));
  app.route("/repos", hubRepoRoutes());
  app.route("/repos", hubHistoryRoutes());
  app.route("/repos", hubObjectRoutes());

  app.use("/commits/*", authorizeProject(resolveHubCommitRoute));
  app.route("/commits", hubCommitRoutes());

  return app;
}
