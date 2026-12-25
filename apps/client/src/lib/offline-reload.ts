/**
 * Reloads the offline document when the connection returns. Inline, because
 * the service worker serves the page without the framework's scripts; the
 * reload asks for the page that was wanted, since the offline document stands
 * in at that page's own address.
 */
export const OFFLINE_RELOAD_SCRIPT = `addEventListener("online",function(){location.reload()});`;
