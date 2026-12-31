import { type Context, Hono } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import { HTTPException } from "hono/http-exception";
import { extname } from "node:path";
import { z } from "zod";
import type { AuthType } from "../auth.js";
import {
  commentWithRepliesSchema,
  commentWithUserSchema,
} from "../db/queries/comments.js";
import {
  assertDownloads,
  createShareComment,
  deleteShareComment,
  editShareCommentSchema,
  getShareComments,
  getSharelink,
  newShareCommentSchema,
  recordShareOpen,
  resolveSharelinkCoverTrack,
  resolveSharelinkDownloads,
  resolveSharelinkStreamTrack,
  type ShareVisitor,
  sharelinkWithTracksSchema,
  unlockSharelink,
  updateShareComment,
} from "../db/queries/sharelinks.js";
import { uniqueEntryName } from "../lib/archive.js";
import { clientAddress } from "../lib/client-address.js";
import { betterAuthUrl } from "../lib/env.js";
import { describer, idValue, params, respond, validator } from "../lib/http.js";
import {
  ensureVariantKey,
  isVariantWidth,
  VARIANT_CONTENT_TYPES,
  VARIANT_WIDTHS,
} from "../lib/images.js";
import { contentDisposition, fileResponse } from "../lib/serve-file.js";
import { unlockCookieName, UNLOCK_MS } from "../lib/share-password.js";
import { readStoredStream } from "../lib/storage.js";
import { streamOf } from "../lib/stream.js";
import { zipChunks, type ZipEntry } from "../lib/zip.js";
import { guestAccess, guestOrMember } from "../middleware/authenticated.js";
import { rateLimit, spendToken } from "../middleware/rate-limit.js";
import { logComment } from "./activity-log.js";

const { describe, describeRaw } = describer("Share page");

/**
 * A share's guest-facing surface: what a reader who holds nothing but the
 * token — signed out, or signed in as the anonymous session a share page
 * mints for commenting — may reach, while the instance allows guests
 * (`guestAccess`, first on every route; members pass it either way). That
 * includes editing and deleting a comment, since a comment's gate is the
 * token plus authorship (`assertShareComment` below the token check, then the
 * comment queries' own author-only check), never project membership — a guest
 * wrote it, so a guest edits or deletes it. `routes/sharelinks.ts` holds the
 * share link's own management (list, options, create, patch, delete,
 * snapshot), gated at `authenticated`, which never sees a guest at all.
 *
 * Every route passes its `visitor` to the query layer, whose one row read
 * (`getSharelinkRow`) is where a link that is off, expired or locked behind a
 * password turns them away, files and comments included.
 */
const app = new Hono<{ Variables: AuthType }>();

const unlockOf = (c: Context) =>
  getCookie(c, unlockCookieName(c.req.param("token") ?? ""));

const visitorOf = (c: Context): ShareVisitor => ({
  userId: (c.get("user") as AuthType["user"])?.id ?? null,
  unlock: unlockOf(c),
});

const commentThreadSchema = z.array(commentWithRepliesSchema);

/** The `id` query parameter naming a track audio, on the routes that grant
 * access to one track within a share. */
const trackAudioIdQuery = z.object({ id: idValue });

/** Anything that would break out of the quoted filename, or out of its
 *  directory, once a browser writes the download to disk. */
const safeFilename = (value: string) =>
  value.replace(/["\\\r\n]/g, "").replace(/[/\\]/g, "-");

/**
 * What a download is saved as: the track's title with the file's real
 * extension. The name it was uploaded under is the team's, and never reaches
 * a guest.
 */
const downloadFilename = (title: string | undefined, name = "") =>
  safeFilename(`${title?.trim() || "Untitled"}${extname(name)}`);

app.get(
  "/:token",
  guestAccess,
  rateLimit("share-read"),
  describe(
    "Get a share link. Its details and the tracks it currently grants. A link with a password answers 403 `password_required`, here and on every route below, until the visitor unlocks it.",
    { schema: sharelinkWithTracksSchema },
    403,
    404,
    410
  ),
  async (c) =>
    respond(
      c,
      sharelinkWithTracksSchema,
      await getSharelink(c.req.param("token"), visitorOf(c))
    )
);

const unlockSchema = z.object({ password: z.string().min(1).max(128) });

app.post(
  "/:token/unlock",
  guestAccess,
  describeRaw(
    "Give a share link's password. A right one sets a signed cookie that opens the link and everything it serves for a week, or until the password changes; a wrong one is a 403 `wrong_password`.",
    { status: 204, description: "Unlocked" },
    400,
    403,
    404,
    410,
    429
  ),
  validator("json", unlockSchema),
  async (c) => {
    const token = c.req.param("token");
    // Metered per address, never per user: a guest account costs nothing to
    // make, so keying on one would hand out fresh attempts. And per link, for
    // many addresses together. The address comes first: a try it refuses takes
    // nothing from the link's allowance, which everyone shares.
    spendToken("share-unlock", clientAddress(c));
    spendToken("share-unlock-link", token);

    const unlock = await unlockSharelink(token, c.req.valid("json").password);
    if (unlock !== null) {
      setCookie(c, unlockCookieName(token), unlock, {
        // The share page, its media proxies and the API's own paths all read it.
        path: "/",
        httpOnly: true,
        sameSite: "Lax",
        secure: betterAuthUrl.startsWith("https://"),
        maxAge: UNLOCK_MS / 1000,
      });
    }
    return c.body(null, 204);
  }
);

/** Whatever fetches a page to preview or index it, rather than to hear it. */
const ROBOT = /bot|crawl|spider|slurp|preview|facebookexternalhit|embedly/i;

app.post(
  "/:token/opened",
  guestAccess,
  rateLimit("share-read"),
  describeRaw(
    "Count a visit to a share. Sent by the share page once it is on someone's screen; a visit by the project's own members or by a link preview robot is not counted. Only a total and the time of the last visit are kept.",
    { status: 204, description: "Counted, or left out" },
    403,
    404,
    410
  ),
  async (c) => {
    if (!ROBOT.test(c.req.header("user-agent") ?? "")) {
      await recordShareOpen(c.req.param("token"), visitorOf(c));
    }
    return c.body(null, 204);
  }
);

app.get(
  "/:token/stream",
  guestAccess,
  rateLimit("share-stream"),
  describeRaw(
    "Stream or download one of the share's tracks. Needs no authentication.",
    { description: "The audio bytes" },
    400,
    403,
    404,
    410
  ),
  validator(
    "query",
    trackAudioIdQuery.extend({ download: z.string().optional() })
  ),
  async (c) => {
    const { id, download } = c.req.valid("query");
    const { sharelink, track } = await resolveSharelinkStreamTrack(
      c.req.param("token"),
      id,
      visitorOf(c)
    );

    const wantsDownload = download !== undefined;
    if (wantsDownload) assertDownloads(sharelink);

    const { assetPath, type, name } = track;
    if (!assetPath || !type) throw new HTTPException(404);

    return fileResponse(c, assetPath, {
      type,
      filename: downloadFilename(track.title, name),
      attachment: wantsDownload,
    });
  }
);

/**
 * The files of a share as zip entries, each under its own track number, so a
 * track with no audio leaves a gap. One without a number follows the last.
 */
function* downloadEntries(
  files: {
    title: string;
    position: number | null;
    assetPath: string;
    fileName: string;
  }[]
): Generator<ZipEntry> {
  const used = new Set<string>();
  let last = 0;
  const numbered = files.map((file) => {
    last = file.position ?? last + 1;
    return { ...file, position: last };
  });
  const digits = Math.max(
    2,
    ...numbered.map((file) => String(file.position).length)
  );
  for (const file of numbered) {
    const number = String(file.position).padStart(digits, "0");
    const name = uniqueEntryName(
      safeFilename(`${number} ${file.title}${extname(file.fileName)}`),
      used
    );
    used.add(name);
    yield { name, data: readStoredStream(file.assetPath) };
  }
}

app.get(
  "/:token/download",
  guestAccess,
  rateLimit("share-stream"),
  describeRaw(
    "Download everything the share plays as one zip, numbered in its order. 403 when the link does not allow downloads.",
    { description: "The zip" },
    403,
    404,
    410
  ),
  async (c) => {
    const { title, files } = await resolveSharelinkDownloads(
      c.req.param("token"),
      visitorOf(c)
    );
    if (files.length === 0) throw new HTTPException(404);
    return c.body(streamOf(zipChunks(downloadEntries(files))), 200, {
      "Content-Type": "application/zip",
      "Content-Disposition": contentDisposition(
        "attachment",
        `${safeFilename(title)}.zip`
      ),
      "Cache-Control": "private, no-store",
    });
  }
);

/**
 * The encodings this route offers, a strict subset of `VARIANT_FORMATS`: a
 * cover is a photo, never a logo, so it has no need of PNG's transparency,
 * and the poster that fetches this route with `format=jpeg` is the one
 * consumer that cannot read WebP.
 */
const SHARE_COVER_FORMATS = ["webp", "jpeg"] as const;

app.get(
  "/:token/cover/:id",
  guestAccess,
  rateLimit("share-stream"),
  describeRaw(
    "The cover of one of the share's tracks, as WebP or JPEG",
    { description: "The image bytes" },
    400,
    404,
    410
  ),
  params({ token: z.string(), id: idValue }),
  validator(
    "query",
    z.object({
      w: z.string().optional(),
      format: z.enum(SHARE_COVER_FORMATS).optional(),
    })
  ),
  async (c) => {
    const { id } = c.req.valid("param");
    const { artwork } = await resolveSharelinkCoverTrack(
      c.req.param("token"),
      id,
      visitorOf(c)
    );
    if (!artwork) throw new HTTPException(404);

    // Only the resizes are served, never the original: a variant has a
    // content type this route knows without sniffing a UUID-named file, and
    // the three widths are the only ones any caller asks for.
    const { w, format = "webp" } = c.req.valid("query");
    const width = Number(w ?? 1024);
    if (!isVariantWidth(width)) {
      throw new HTTPException(400, {
        message: `Width must be one of ${VARIANT_WIDTHS.join(", ")}`,
      });
    }

    const key = await ensureVariantKey(artwork.assetPath, width, format);

    return c.body(readStoredStream(key), {
      headers: {
        "Content-Type": VARIANT_CONTENT_TYPES[format],
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, max-age=3600",
      },
    });
  }
);

app.get(
  "/:token/comments",
  guestAccess,
  rateLimit("share-read"),
  describe(
    "Get the comments on one of the share's tracks that the reader may see: their own with every reply, other guests' on this link unless it keeps guests apart, and the team's only when the link shows them",
    { schema: commentThreadSchema },
    400,
    404,
    410
  ),
  validator("query", trackAudioIdQuery),
  async (c) =>
    respond(
      c,
      commentThreadSchema,
      await getShareComments(
        c.req.param("token"),
        c.req.valid("query").id,
        c.get("user")?.id ?? null,
        unlockOf(c)
      )
    )
);

app.post(
  "/:token/comments",
  guestAccess,
  guestOrMember,
  rateLimit("share-comment"),
  describe(
    "Leave a timestamped comment on one of the share's tracks. 403 when the project takes no comments through its share links.",
    { schema: commentWithUserSchema, status: 201 },
    400,
    403,
    404,
    410
  ),
  validator("json", newShareCommentSchema),
  async (c) => {
    const comment = await createShareComment(
      c.req.param("token"),
      c.get("user")!.id,
      c.req.valid("json"),
      unlockOf(c)
    );
    await logComment(c, comment, comment.projectId);
    return respond(c, commentWithUserSchema, comment, 201);
  }
);

app.patch(
  "/:token/comments/:id",
  guestAccess,
  guestOrMember,
  rateLimit("share-comment"),
  describe(
    "Edit a comment left through this share",
    { schema: commentWithUserSchema },
    400,
    403,
    404,
    410
  ),
  params({ token: z.string(), id: idValue }),
  validator("json", editShareCommentSchema),
  async (c) =>
    respond(
      c,
      commentWithUserSchema,
      await updateShareComment(
        c.req.param("token"),
        c.get("user")!.id,
        c.req.valid("param").id,
        c.req.valid("json"),
        unlockOf(c)
      )
    )
);

app.delete(
  "/:token/comments/:id",
  guestAccess,
  guestOrMember,
  rateLimit("share-comment"),
  describeRaw(
    "Delete a comment left through this share",
    { status: 204, description: "Comment deleted" },
    400,
    403,
    404,
    410
  ),
  params({ token: z.string(), id: idValue }),
  async (c) => {
    await deleteShareComment(
      c.req.param("token"),
      c.get("user")!.id,
      c.req.valid("param").id,
      unlockOf(c)
    );
    return c.body(null, 204);
  }
);

export default app;
