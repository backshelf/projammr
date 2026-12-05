import "server-only";
import { anonymousClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";
import { getCookieCache } from "better-auth/cookies";
import { headers } from "next/headers";
import { serverApiBaseUrl } from "@workspace/api/lib/api-base-url";
import { requestProtocol } from "@/lib/request-origin";

const BETTER_AUTH_COOKIE_PREFIX = "better-auth";
const SESSION_DATA_COOKIES = [
  `${BETTER_AUTH_COOKIE_PREFIX}.session_data`,
  `__Secure-${BETTER_AUTH_COOKIE_PREFIX}.session_data`,
] as const;

function cookieNamesIn(cookieHeader: string | null): Set<string> {
  const names = new Set<string>();
  if (!cookieHeader) return names;
  for (const part of cookieHeader.split(";")) {
    const trimmed = part.trim();
    const eq = trimmed.indexOf("=");
    if (eq > 0) names.add(trimmed.slice(0, eq));
  }
  return names;
}

function setCookieName(header: string): string | null {
  const pair = header.split(";", 1)[0]?.trim();
  if (!pair) return null;
  const eq = pair.indexOf("=");
  return eq > 0 ? pair.slice(0, eq) : null;
}

/**
 * Produces `Max-Age=0` `Set-Cookie` headers for any Better Auth `session_data`
 * cookie present on `requestHeaders` that is not already being overwritten by
 * `existingSetCookies`. Used when the API reports a revoked/missing session so
 * the browser drops the stale versionless cache cookie instead of looping.
 */
export function clearStaleSessionCookieHeaders(
  requestHeaders: Headers,
  existingSetCookies: readonly string[] = []
): string[] {
  const present = cookieNamesIn(requestHeaders.get("Cookie"));
  const alreadySet = new Set(
    existingSetCookies
      .map(setCookieName)
      .filter((name): name is string => name !== null)
  );
  const clearing: string[] = [];
  for (const name of SESSION_DATA_COOKIES) {
    if (!present.has(name) || alreadySet.has(name)) continue;
    const secure = name.startsWith("__Secure-") ? "; Secure" : "";
    clearing.push(
      `${name}=; Path=/; Max-Age=0; HttpOnly${secure}; SameSite=Lax`
    );
  }
  return clearing;
}

function filterAuthCookies(cookieHeader: string | null): string | null {
  if (!cookieHeader) return null;
  const authCookies = cookieHeader
    .split(";")
    .map((c) => c.trim())
    .filter(
      (c) =>
        c.startsWith(`${BETTER_AUTH_COOKIE_PREFIX}.`) ||
        c.startsWith(`__Secure-${BETTER_AUTH_COOKIE_PREFIX}.`)
    )
    .join("; ");
  return authCookies || null;
}

export const authServerClient = createAuthClient({
  plugins: [anonymousClient()],
  baseURL: serverApiBaseUrl,
  fetchOptions: {
    onRequest: async (context) => {
      const headersList = await headers();
      const authCookies = filterAuthCookies(headersList.get("Cookie"));
      if (authCookies) {
        context.headers.set("Cookie", authCookies);
      }
      const forwarded = headersList.get("x-forwarded-for");
      if (forwarded) {
        context.headers.set("X-Forwarded-For", forwarded);
      }
    },
  },
});

export type SessionData = typeof authServerClient.$Infer.Session;

/**
 * Fetches `/api/auth/get-session` directly so the proxy can capture any
 * refreshed `Set-Cookie` headers (notably Better Auth's 5-minute `session_data`
 * cache) and forward them both to the downstream RSC render and to the browser.
 */
export async function fetchSessionWithCookies(
  requestHeaders: Headers
): Promise<{
  fetched: {
    data: SessionData | null;
    error: { status?: number } | null;
  } | null;
  setCookies: string[];
}> {
  const authCookies = filterAuthCookies(requestHeaders.get("Cookie"));
  const forwardHeaders: Record<string, string> = {};
  if (authCookies) forwardHeaders.Cookie = authCookies;
  const forwarded = requestHeaders.get("x-forwarded-for");
  if (forwarded) forwardHeaders["X-Forwarded-For"] = forwarded;
  try {
    const res = await fetch(`${serverApiBaseUrl}/api/auth/get-session`, {
      headers:
        Object.keys(forwardHeaders).length > 0 ? forwardHeaders : undefined,
      cache: "no-store",
    });
    const setCookies = res.headers.getSetCookie();
    if (!res.ok) {
      const clearing =
        res.status === 401
          ? [
              ...setCookies,
              ...clearStaleSessionCookieHeaders(requestHeaders, setCookies),
            ]
          : [];
      return {
        fetched: { data: null, error: { status: res.status } },
        setCookies: clearing,
      };
    }
    const data = (await res.json().catch(() => null)) as SessionData | null;
    return {
      fetched: { data, error: null },
      setCookies: data
        ? setCookies
        : [
            ...setCookies,
            ...clearStaleSessionCookieHeaders(requestHeaders, setCookies),
          ],
    };
  } catch {
    return { fetched: null, setCookies: [] };
  }
}

/**
 * The API signs the session cookie, so reading it back here needs the same
 * secret. Absent, every read would fall back to an HTTP round trip per render
 * and nothing would say why, so this is a startup error rather than a silent
 * loss of the fast path.
 */
function authSecret(): string {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret) {
    throw new Error(
      "BETTER_AUTH_SECRET is not set. The client verifies the session cookie in-process and needs the same secret the API signs it with."
    );
  }
  return secret;
}

/**
 * The session Better Auth mirrored into the signed `session_data` cookie, or
 * null when it is absent, tampered with, or past its `cookieCache` lifetime.
 *
 * The API names the cookie `__Secure-better-auth.session_data` when its own
 * `BETTER_AUTH_URL` is https, and every deployment sets that to the public
 * origin the browser uses. So the name to read follows the scheme of the
 * request itself: a browser only keeps a `__Secure-` cookie from an https
 * page, and reading only that name there means an unprefixed cookie planted
 * over http is never trusted. A request whose scheme disagrees with the API's
 * setting finds no cookie and costs one API read, never a wrong answer.
 */
export async function readCachedSessionCookie(): Promise<SessionData | null> {
  const requestHeaders = await headers();
  const cached = await getCookieCache(requestHeaders, {
    secret: authSecret(),
    isSecure: requestProtocol(requestHeaders) === "https",
  });

  return (cached as SessionData | null) ?? null;
}
