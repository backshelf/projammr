"use client";
import { useEffect, useEffectEvent, useState } from "react";

const DEBOUNCE_MS = 150;

/**
 * Reads `key` from the server once it has stopped changing, aborting a read a
 * newer key replaces. `data` is the last answer, kept while the next one is on
 * its way so a list does not blink between keystrokes, and null with no key or
 * after a failure. `settled` says `data` is the answer to this key.
 */
export function useDebouncedRead<T>(
  key: string | null,
  read: (key: string, signal: AbortSignal) => Promise<T | null>
): { data: T | null; settled: boolean } {
  const [answer, setAnswer] = useState<{ key: string; data: T | null } | null>(
    null
  );
  if (key === null && answer) setAnswer(null);
  const onRead = useEffectEvent(read);

  useEffect(() => {
    if (key === null) return;
    const controller = new AbortController();
    const timeout = setTimeout(async () => {
      const data = await onRead(key, controller.signal).catch(() => null);
      if (!controller.signal.aborted) setAnswer({ key, data });
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timeout);
      controller.abort();
    };
  }, [key]);

  return {
    data: key === null ? null : (answer?.data ?? null),
    settled: key === null || answer?.key === key,
  };
}
