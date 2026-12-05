import { fetchSessionWithCookies } from "@/lib/auth-server";
import { nextPath, signInUrlFor } from "@/lib/next-path";
import { isSignedOut, resolveSessionState } from "@/lib/session-state";
import { NextRequest, NextResponse } from "next/server";

/**
 * 401 recovery boundary for routes that fast-pathed through the versionless
 * `session_data` cookie cache before an API read rejected the caller.
 * Always re-verifies against `/api/auth/get-session`, clears any stale
 * `session_data` cookie when the session is gone, and redirects without
 * bouncing back into a `/sign-in` loop.
 */
export async function GET(request: NextRequest) {
  const { fetched, setCookies } = await fetchSessionWithCookies(
    request.headers
  );
  const session = resolveSessionState(null, fetched);

  const rawNext = request.nextUrl.searchParams.get("next") ?? undefined;
  const safeNext = rawNext ? nextPath(rawNext) : null;

  let target: string;
  if (isSignedOut(session)) {
    target = safeNext && safeNext !== "/" ? signInUrlFor(safeNext) : "/sign-in";
  } else if (session.kind === "member" && setCookies.length > 0) {
    target = safeNext ?? "/";
  } else {
    target = "/";
  }

  const response = NextResponse.redirect(new URL(target, request.url));
  response.headers.set("cache-control", "no-store");
  for (const cookie of setCookies) {
    response.headers.append("Set-Cookie", cookie);
  }
  return response;
}
