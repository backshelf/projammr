"use client";

import { createDeferredLyricsDictionary } from "@/components/track/deferred-lyrics-dictionary";
import { LyricsContext } from "@workspace/ui/components/block-editor/lyrics/context";
import { useSearchParams } from "next/navigation";
import {
  type PropsWithChildren,
  use,
  useEffect,
  useMemo,
  useState,
} from "react";

/**
 * Defers `/api/lyrics/analyze` calls from any lyrics editor mounted below until
 * this container enters the viewport with the Studio drawer closed (`?studio=`
 * absent), or receives focus directly.
 */
export function DeferredLyricsGate({
  active = false,
  children,
}: PropsWithChildren<{ active?: boolean }>) {
  const searchParams = useSearchParams();
  const studioOpen = searchParams?.get("studio") != null;

  const parentLyrics = use(LyricsContext);
  const parentDictionary = parentLyrics?.dictionary ?? null;
  const deferred = useMemo(
    () =>
      parentDictionary
        ? createDeferredLyricsDictionary(parentDictionary)
        : null,
    [parentDictionary]
  );
  const deferredContext = useMemo(
    () =>
      parentLyrics && deferred
        ? { dictionary: deferred.dictionary, prefixes: parentLyrics.prefixes }
        : parentLyrics,
    [parentLyrics, deferred]
  );

  useEffect(() => () => deferred?.dispose(), [deferred]);

  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const [inView, setInView] = useState(false);

  useEffect(() => {
    if (!container || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        setInView(true);
        observer.disconnect();
      }
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, [container]);

  useEffect(() => {
    if (active || (inView && !studioOpen)) {
      deferred?.activate();
    }
  }, [active, inView, studioOpen, deferred]);

  const content = (
    <div ref={setContainer} onFocusCapture={() => deferred?.activate()}>
      {children}
    </div>
  );

  return deferredContext ? (
    <LyricsContext value={deferredContext}>{content}</LyricsContext>
  ) : (
    content
  );
}
