"use client";

import { ditPlatformOf } from "@/lib/dit";
import type { DitPlatform } from "@workspace/ui/lib/site";
import { useSyncExternalStore } from "react";

/** The platform never changes for the life of the document. */
const subscribe = () => () => {};

/** {@link ditPlatformOf} this browser; null on the server, which cannot know. */
export function useDitPlatform(): DitPlatform | null {
  return useSyncExternalStore(
    subscribe,
    () => ditPlatformOf(navigator),
    () => null
  );
}
