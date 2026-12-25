import { invalidateCachedInstance } from "@/lib/instance-cache";
import { signInUrlFor } from "@/lib/next-path";
import { parseId } from "@/lib/route-pattern";
import { getProxySession, isSignedOut } from "@/lib/session";
import { serverApiBaseUrl } from "@workspace/api/lib/api-base-url";
import { NextRequest, NextResponse } from "next/server";

/** The paths the API answers on this origin. */
const API_PATH = /^\/(api|\.well-known)(\/|$)/;

/**
 * Sensitive routes that bypass the versionless in-process `session_data` cookie
 * cache and verify against `/api/auth/get-session` directly so account
 * disabling, demotion, or deletion takes effect immediately.
 */
const SENSITIVE_SESSION_PATH = /^\/(admin|settings\/instance)(\/|$)/;

/** Extracts the first segment under `/project/:id` when it is a canonical id. */
const PROJECT_PATH = /^\/project\/([^/]+)(?:\/|$)/;

function projectIdFromPath(pathname: string): number | null {
  const segment = PROJECT_PATH.exec(pathname)?.[1];
  return segment ? parseId(segment) : null;
}

/**
 * Whether the browser is loading a page, rather than the router fetching one.
 * The router also fetches a page the reader has only hovered over, so a fetch
 * says nothing about which project is open; `CurrentProjectProvider` writes the
 * cookie once a client navigation lands.
 */
function isPageLoad(request: NextRequest): boolean {
  return request.headers.get("accept")?.includes("text/html") ?? false;
}

/**
 * Merges `name=value` pairs from API `Set-Cookie` headers into the outgoing
 * `Cookie` header forwarded to Next's RSC render, replacing any stale values
 * of the same cookie name so layouts and server fetches hit the fresh cache.
 */
function mergeSetCookiesIntoCookieHeader(
  existingCookie: string | null,
  setCookies: readonly string[]
): string {
  const jar = new Map<string, string>();
  if (existingCookie) {
    for (const part of existingCookie.split(";")) {
      const trimmed = part.trim();
      const eq = trimmed.indexOf("=");
      if (eq > 0) jar.set(trimmed.slice(0, eq), trimmed.slice(eq + 1));
    }
  }
  for (const header of setCookies) {
    const pair = header.split(";", 1)[0]?.trim();
    if (!pair) continue;
    const eq = pair.indexOf("=");
    if (eq <= 0) continue;
    const name = pair.slice(0, eq);
    const value = pair.slice(eq + 1);
    if (value === "" || /;\s*max-age=0(?:\s*;|$)/i.test(header)) {
      jar.delete(name);
    } else {
      jar.set(name, value);
    }
  }
  return Array.from(jar, ([k, v]) => `${k}=${v}`).join("; ");
}

/**
 * Every browser→API request goes through here, which is what makes them
 * same-origin with the page: the HttpOnly session cookie is first-party to
 * this origin, so it rides each one with no CORS and no cross-site cookie
 * rules to satisfy. Nothing is shadowed — the app has no `src/app/api`. The
 * RFC 9728 and RFC 8414 discovery documents under `/.well-known` come too:
 * Better Auth serves them from its request hook, and the MCP resource
 * identifier names this origin.
 *
 * The target is `serverApiBaseUrl`, read from the environment when the server
 * starts. A `rewrites()` entry in `next.config.ts` could not be pointed at the
 * API that way: `output: "standalone"` serialises the config at build time, so
 * its target would be fixed in the image.
 *
 * Caddy's or Tailscale's `X-Forwarded-For` entry goes on **unchanged**, so a
 * request that reaches the API through this service carries the same
 * one-entry chain as one the proxy routed straight to `api:8080`. The server's
 * `TRUSTED_PROXY_HOPS = 1` therefore reads the same position whichever way a
 * request arrived; a hop added here would make the two paths disagree about
 * where the real caller sits, and `clientAddress` would fall back to the
 * socket — collapsing every unauthenticated caller into one rate-limit bucket.
 * Next's forward adds no hop of its own, so this re-set is belt-and-braces
 * rather than load-bearing: it pins the pass-through here instead of
 * depending on that internal.
 */
function forwardToApi(request: NextRequest): NextResponse {
  const { pathname, search } = request.nextUrl;
  // Instance settings and branding mutations pass through this same-origin
  // proxy, so clearing the process-wide instance snapshot here ensures the
  // next server render sees updated branding and policy flags immediately.
  if (
    request.method !== "GET" &&
    request.method !== "HEAD" &&
    pathname.startsWith("/api/settings/instance")
  ) {
    invalidateCachedInstance();
  }
  const headers = new Headers(request.headers);
  const forwarded = headers.get("x-forwarded-for");
  if (forwarded) headers.set("x-forwarded-for", forwarded);
  return NextResponse.rewrite(
    new URL(`${serverApiBaseUrl}${pathname}${search}`),
    { request: { headers } }
  );
}

/**
 * An optimistic gate, not the authorization: every API route establishes the
 * caller itself. So a session the proxy could not read is let through rather
 * than bounced — the pages behind it handle a failing API, whereas redirecting
 * would send a reader round a loop that only adds to the traffic that broke
 * the read in the first place.
 */
export async function proxy(request: NextRequest) {
  if (API_PATH.test(request.nextUrl.pathname)) return forwardToApi(request);

  const bypassCookieCache = SENSITIVE_SESSION_PATH.test(
    request.nextUrl.pathname
  );
  const { session, setCookies } = await getProxySession(request.headers, {
    bypassCookieCache,
  });
  if (isSignedOut(session)) {
    const { pathname, search } = request.nextUrl;
    const response = NextResponse.redirect(
      new URL(signInUrlFor(pathname + search), request.url)
    );
    for (const cookie of setCookies) {
      response.headers.append("Set-Cookie", cookie);
    }
    return response;
  }

  const routeProjectId = projectIdFromPath(request.nextUrl.pathname);
  const projectSetCookie =
    routeProjectId !== null &&
    request.cookies.get("currentProject")?.value !== String(routeProjectId)
      ? `currentProject=${routeProjectId}; Path=/; SameSite=Lax`
      : null;

  const outgoingSetCookies = projectSetCookie
    ? [...setCookies, projectSetCookie]
    : setCookies;

  if (outgoingSetCookies.length > 0) {
    const persisted = isPageLoad(request) ? outgoingSetCookies : setCookies;
    const headers = new Headers(request.headers);
    headers.set(
      "cookie",
      mergeSetCookiesIntoCookieHeader(headers.get("cookie"), outgoingSetCookies)
    );
    const response = NextResponse.next({ request: { headers } });
    for (const cookie of persisted) {
      response.headers.append("Set-Cookie", cookie);
    }
    return response;
  }
}

export const config = {
  matcher: [
    // Everything a real member's account reaches. `/`, `/share/:token` and
    // `/invite/:token` stay open to a guest's anonymous session — those are
    // the only pages an anonymous account is meant to use.
    "/project/:path*",
    "/projects",
    "/notes/:path*",
    "/profile/:path*",
    "/admin/:path*",
    "/settings/:path*",
    // What `forwardToApi` sends on to the API.
    "/api/:path*",
    "/.well-known/:path*",
  ],
};
