import "server-only";
import { serverApiBaseUrl } from "@workspace/api/lib/api-base-url";

/**
 * Whether a password-reset token can still be used, as Better Auth's own
 * `GET /reset-password/:token` answers it: a redirect that carries either the
 * token back or an error. Looking does not use the token up. One that could
 * not be checked counts as good, since setting the password says so again.
 */
export async function resetTokenStands(token: string): Promise<boolean> {
  const callback = new URLSearchParams({ callbackURL: "/reset-password" });
  try {
    const res = await fetch(
      `${serverApiBaseUrl}/api/auth/reset-password/${encodeURIComponent(token)}?${callback}`,
      { redirect: "manual", cache: "no-store" }
    );
    const location = res.headers.get("location");
    return (
      location === null ||
      !new URL(location, serverApiBaseUrl).searchParams.has("error")
    );
  } catch {
    return true;
  }
}
