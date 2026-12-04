"use client";

import { clearImageCache } from "@/lib/sign-out";
import { useEffect } from "react";

/**
 * Purges cached private artwork whenever the signed-out app shell renders
 * (for example after an expired or revoked session is sent to `/sign-in`).
 */
export function ClearImageCache() {
  useEffect(() => {
    void clearImageCache().catch(() => undefined);
  }, []);

  return null;
}
