import { trustedOrigins, trustedProxyHops } from "./env.js";

/**
 * The HTTP(S) scheme the client used to reach this server. When one or more
 * trusted reverse proxies sit in front (`TRUSTED_PROXY_HOPS > 0`), the
 * rightmost `hops`-th `X-Forwarded-Proto` entry overrides the socket's own
 * URL protocol — matching `clientAddress`'s right-to-left hop counting so a
 * spoofed client header cannot change the expected scheme.
 */
function requestProtocol(
  request: Request,
  hops = trustedProxyHops
): "http:" | "https:" | null {
  if (hops > 0) {
    const forwarded = (request.headers.get("x-forwarded-proto") ?? "")
      .split(",")
      .map((entry) => entry.trim().toLowerCase())
      .filter(Boolean);
    const proto = forwarded.at(-hops);
    if (proto === "http" || proto === "https") return `${proto}:`;
  }
  try {
    const { protocol } = new URL(request.url);
    if (protocol === "http:" || protocol === "https:") return protocol;
  } catch {
    // Malformed request URL falls through to null.
  }
  return null;
}

/**
 * The normalized origin (`scheme://host[:port]`) a request declares for itself
 * when both its scheme and its case-folded `Host` match the request.
 *
 * A browser only pairs `Origin` and `Host` with matching scheme for a
 * genuinely same-origin request, and can forge neither. A non-browser client
 * can set both, but it could as easily send an origin the server already
 * trusts, so treating the pairing as same-origin gives nothing away.
 */
export function sameOrigin(
  request: Request | undefined,
  hops = trustedProxyHops
): string | null {
  if (!request) return null;
  const origin = request.headers.get("origin");
  const host = request.headers.get("host")?.trim().toLowerCase();
  if (!origin || !host) return null;

  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;

  const expectedProtocol = requestProtocol(request, hops);
  if (!expectedProtocol || parsed.protocol !== expectedProtocol) return null;

  let normalizedHost: string;
  try {
    normalizedHost = new URL(`${expectedProtocol}//${host}`).host;
  } catch {
    return null;
  }

  return parsed.host === normalizedHost ? parsed.origin : null;
}

/**
 * Whether `origin` is allowed for `request`: either listed in the configured
 * `trustedOrigins`, or matching the request's own scheme and `Host` via
 * {@link sameOrigin}. Shared by Hono CORS, CSRF protection, Better Auth, and
 * MCP routes so every layer agrees on alternate LAN/Tailscale hostnames.
 */
export function isAllowedOrigin(
  origin: string,
  request?: Request,
  hops = trustedProxyHops
): boolean {
  if (trustedOrigins.includes(origin.toLowerCase())) return true;
  if (!request) return false;
  const own = sameOrigin(request, hops);
  if (!own) return false;
  try {
    return new URL(origin).origin === own;
  } catch {
    return false;
  }
}
