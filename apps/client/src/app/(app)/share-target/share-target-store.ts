"use client";

import { SHARE_TARGET_CACHE, SHARE_TARGET_META_KEY } from "@/lib/sw-classify";

type StashedFileMeta = {
  key: string;
  name: string;
  type: string;
  size: number;
};

type StashedShareMeta = {
  title?: string;
  text?: string;
  url?: string;
  files?: StashedFileMeta[];
  receivedAt?: number;
};

export type SharedPayload = {
  title: string;
  text: string;
  url: string;
  files: File[];
};

/**
 * Reads the shared files and metadata stashed by `public/sw.js` in Cache API,
 * falling back to URL search params when present.
 */
export async function readSharedPayload(
  fallback?: Partial<Pick<SharedPayload, "title" | "text" | "url">>
): Promise<SharedPayload | null> {
  const fromQuery: SharedPayload = {
    title: (fallback?.title ?? "").trim(),
    text: (fallback?.text ?? "").trim(),
    url: (fallback?.url ?? "").trim(),
    files: [],
  };

  if (typeof caches !== "undefined") {
    try {
      const cache = await caches.open(SHARE_TARGET_CACHE);
      const metaRes = await cache.match(SHARE_TARGET_META_KEY);
      if (metaRes) {
        const meta = (await metaRes.json()) as StashedShareMeta;
        const files: File[] = [];
        for (const item of meta.files ?? []) {
          const fileRes = await cache.match(item.key);
          if (!fileRes) continue;
          const buffer = await fileRes.arrayBuffer();
          files.push(
            new File([buffer], item.name, {
              type:
                item.type ||
                fileRes.headers.get("Content-Type") ||
                "audio/mpeg",
            })
          );
        }
        const payload: SharedPayload = {
          title: (meta.title ?? "").trim(),
          text: (meta.text ?? "").trim(),
          url: (meta.url ?? "").trim(),
          files,
        };
        if (
          payload.files.length > 0 ||
          payload.title ||
          payload.text ||
          payload.url
        ) {
          return payload;
        }
      }
    } catch {
      // Cache API unavailable or blocked; fall back to URL params below.
    }
  }

  if (fromQuery.title || fromQuery.text || fromQuery.url) {
    return fromQuery;
  }
  return null;
}

/** Clears any stashed Web Share Target payload from Cache API. */
export async function clearSharedPayload(): Promise<void> {
  if (typeof caches === "undefined") return;
  try {
    const cache = await caches.open(SHARE_TARGET_CACHE);
    const keys = await cache.keys();
    await Promise.all(keys.map((key) => cache.delete(key)));
  } catch {
    // Ignore storage errors on cleanup.
  }
}
