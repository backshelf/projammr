"use client";

import { uploadLimit } from "@/components/uploads/upload-client";
import { useEffect, useState } from "react";

const UPLOAD_LIMIT_TTL_MS = 60_000;
let cachedLimit: { value: number; expiresAt: number } | null = null;
let inFlightLimit: Promise<number | null> | null = null;

async function readUploadLimit(): Promise<number | null> {
  if (process.env.NODE_ENV === "test") {
    const limit = await uploadLimit();
    return typeof limit === "number" ? limit : null;
  }
  const now = Date.now();
  if (cachedLimit && cachedLimit.expiresAt > now) {
    return cachedLimit.value;
  }
  if (inFlightLimit) return inFlightLimit;

  const pending = Promise.resolve(uploadLimit())
    .then((limit) => {
      if (typeof limit === "number") {
        cachedLimit = {
          value: limit,
          expiresAt: Date.now() + UPLOAD_LIMIT_TTL_MS,
        };
        return limit;
      }
      return null;
    })
    .finally(() => {
      if (inFlightLimit === pending) inFlightLimit = null;
    });
  inFlightLimit = pending;
  return pending;
}

/**
 * The largest file, in bytes, the upload routes take right now, read from
 * `GET /api/uploads/limits` when the drop zone mounts — the instance can change
 * it at any time, so no build-time number stands in for it. Null until the
 * server answers, and when it could not.
 */
export function useUploadLimit(): number | null {
  const [maxBytes, setMaxBytes] = useState<number | null>(() =>
    process.env.NODE_ENV !== "test" &&
    cachedLimit &&
    cachedLimit.expiresAt > Date.now()
      ? cachedLimit.value
      : null
  );

  useEffect(() => {
    let current = true;
    void (async () => {
      const limit = await readUploadLimit();
      if (current && typeof limit === "number") setMaxBytes(limit);
    })();
    return () => {
      current = false;
    };
  }, []);

  return maxBytes;
}
