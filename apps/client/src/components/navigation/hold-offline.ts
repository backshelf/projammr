import type { MouseEvent } from "react";
import { toast } from "sonner";

const TOAST_ID = "pj-offline-page";

/** A probe with no answer by then counts as no connection. */
const PROBE_TIMEOUT_MS = 3000;

/** Links whose held click is being let through. */
const released = new WeakSet<HTMLAnchorElement>();

/**
 * The browser says the network is gone, or `OfflineBanner` shows that a request
 * already failed. Neither is proof: `navigator.onLine` is also false on a
 * laptop with no network that serves the app to itself.
 */
const mayBeOffline = () =>
  !navigator.onLine || document.body.hasAttribute("data-offline");

/** Whether the server answers at all. The service worker passes a HEAD through to the network. */
async function serverAnswers(): Promise<boolean> {
  try {
    await fetch("/icon/small", {
      method: "HEAD",
      cache: "no-store",
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    return true;
  } catch {
    return false;
  }
}

/** Whether the click would load another page of the app into this tab. */
function opensPage(event: MouseEvent<HTMLAnchorElement>): boolean {
  const link = event.currentTarget;
  if (
    event.defaultPrevented ||
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey ||
    link.hasAttribute("download") ||
    (link.target !== "" && link.target !== "_self")
  ) {
    return false;
  }
  return (
    link.origin === location.origin &&
    link.pathname + link.search !== location.pathname + location.search
  );
}

/**
 * Holds a click on a link while the connection looks gone, and answers whether
 * it did. A navigation started offline swaps the page being read for a skeleton
 * that waits for the network, so the server is asked first: the click goes
 * through, whole, if it answers; otherwise the page stays and a notice says
 * why, with a way to try again.
 */
export function holdOffline(event: MouseEvent<HTMLAnchorElement>): boolean {
  const link = event.currentTarget;
  if (released.has(link) || !mayBeOffline() || !opensPage(event)) return false;

  event.preventDefault();
  event.stopPropagation();
  void serverAnswers().then((answers) => {
    if (answers) {
      toast.dismiss(TOAST_ID);
      released.add(link);
      link.click();
      released.delete(link);
      return;
    }
    toast("You're offline", {
      id: TOAST_ID,
      description: "That page needs a connection to open.",
      action: { label: "Try again", onClick: () => link.click() },
    });
  });
  return true;
}
