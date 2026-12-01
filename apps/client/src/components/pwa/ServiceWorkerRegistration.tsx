"use client";

import { useEffect } from "react";
import { toast } from "sonner";

const UPDATE_TOAST_ID = "pj-sw-update";
const UPDATE_THROTTLE_MS = 5 * 60 * 1000;

/**
 * Registers the worker in `public/sw.js`, checks for updates when returning to
 * the app (throttled), and offers a non-intrusive reload toast when a new
 * build is waiting to take over.
 *
 * Only a production build registers a worker: a dev server rewrites its chunks
 * on every edit, and a cached chunk list breaks the page it belongs to.
 */
export function ServiceWorkerRegistration() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production") return;
    if (!("serviceWorker" in navigator)) return;

    let cancelled = false;
    let reloading = false;
    let lastCheck = Date.now();
    let registration: ServiceWorkerRegistration | null = null;
    let trackedInstalling: ServiceWorker | null = null;

    const notifyWaiting = (reg: ServiceWorkerRegistration) => {
      if (cancelled || !navigator.serviceWorker.controller) return;
      toast("Update available", {
        id: UPDATE_TOAST_ID,
        duration: Infinity,
        action: {
          label: "Reload",
          onClick: () => {
            const waiting = reg.waiting;
            if (!waiting) {
              window.location.reload();
              return;
            }
            reloading = true;
            waiting.postMessage({ type: "SKIP_WAITING" });
          },
        },
      });
    };

    const onInstallingStateChange = () => {
      if (
        trackedInstalling?.state === "installed" &&
        registration &&
        navigator.serviceWorker.controller
      ) {
        notifyWaiting(registration);
      }
    };

    const onUpdateFound = () => {
      if (!registration) return;
      trackedInstalling?.removeEventListener(
        "statechange",
        onInstallingStateChange
      );
      trackedInstalling = registration.installing;
      trackedInstalling?.addEventListener(
        "statechange",
        onInstallingStateChange
      );
    };

    const onControllerChange = () => {
      if (!reloading) return;
      reloading = false;
      window.location.reload();
    };

    const onVisibilityChange = () => {
      if (document.visibilityState !== "visible" || !registration) return;
      const now = Date.now();
      if (now - lastCheck < UPDATE_THROTTLE_MS) return;
      lastCheck = now;
      registration.update().catch(() => undefined);
    };

    navigator.serviceWorker.addEventListener(
      "controllerchange",
      onControllerChange
    );
    document.addEventListener("visibilitychange", onVisibilityChange);

    navigator.serviceWorker
      .register("/sw.js", { scope: "/", updateViaCache: "none" })
      .then((reg) => {
        if (cancelled) return;
        registration = reg;
        if (registration.waiting && navigator.serviceWorker.controller) {
          notifyWaiting(registration);
        }
        registration.addEventListener("updatefound", onUpdateFound);
      })
      .catch(() => {
        // A browser in private mode, or one with storage denied, simply goes
        // without: nothing in the app depends on the worker being there.
      });

    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisibilityChange);
      navigator.serviceWorker.removeEventListener(
        "controllerchange",
        onControllerChange
      );
      registration?.removeEventListener("updatefound", onUpdateFound);
      trackedInstalling?.removeEventListener(
        "statechange",
        onInstallingStateChange
      );
    };
  }, []);

  return null;
}
