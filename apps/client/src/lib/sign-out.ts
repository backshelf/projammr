import { IMAGE_CACHE } from "./sw-classify";

/**
 * Purges cached project/track covers from Cache Storage. Shared by explicit
 * sign-out and the signed-out app shell so expired or revoked sessions do not
 * leave private artwork behind in the service worker cache.
 */
export async function clearImageCache() {
  if ("caches" in window) await caches.delete(IMAGE_CACHE);
}

/**
 * Ends the session and reloads: the shell is server-rendered from the session
 * cookie, so the signed-out tree only appears on a fresh request. The artwork
 * the service worker kept is another project's members' to see, so it leaves
 * with the session.
 */
export async function signOut() {
  const { authClient } = await import("@workspace/api/lib/auth-client");
  await authClient.signOut();
  await clearImageCache();
  window.location.reload();
}
