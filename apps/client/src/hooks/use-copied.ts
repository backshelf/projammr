"use client";

import { useCopyText } from "@/components/copy-text/CopyTextProvider";
import { useEffect, useRef, useState } from "react";

/** How long a copy button keeps saying it copied. */
const COPIED_MS = 1500;

/**
 * `copy(text)` puts the text on the clipboard (with the manual fallback of
 * `useCopyText`) and turns `copied` true for a moment once it has.
 */
export function useCopied() {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copyText = useCopyText();

  useEffect(
    () => () => {
      if (timerRef.current !== null) clearTimeout(timerRef.current);
    },
    []
  );

  const copy = async (text: string) => {
    if (await copyText(text)) {
      if (timerRef.current !== null) clearTimeout(timerRef.current);
      setCopied(true);
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        setCopied(false);
      }, COPIED_MS);
    }
  };

  return { copied, copy };
}
