"use client";

import { browserApi } from "@/lib/browser-api";
import { useEffect } from "react";

const visitKey = (token: string) => `share-opened:${token}`;

/**
 * Tells the API the share is on someone's screen, once for each tab, so a
 * reload is not another visit. Sent from here rather than counted on the read,
 * which link previews and prefetches make too; whose visits count is the
 * API's to say. Nothing about the visitor is sent.
 */
export function ShareVisit({ token }: { token: string }) {
  useEffect(() => {
    try {
      if (sessionStorage.getItem(visitKey(token))) return;
      sessionStorage.setItem(visitKey(token), "1");
    } catch {
      // Storage is blocked: count the visit rather than lose it.
    }
    void browserApi
      .POST("/api/share/{token}/opened", { params: { path: { token } } })
      .catch(() => {});
  }, [token]);

  return null;
}
