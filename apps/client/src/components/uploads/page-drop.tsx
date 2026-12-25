"use client";

import { useLatestRef } from "@workspace/ui/hooks/use-latest-ref";
import { AnimatePresence, m, OPTICAL } from "@workspace/ui/lib/motion";
import { type RefObject, useEffect, useState } from "react";

type PageDrop = {
  /** What letting go of the files does: "Drop audio to add a new version". */
  label: string;
  onFiles: (files: File[]) => void;
};

/** The mounted pages' drop targets, the innermost last. */
const targets: RefObject<PageDrop>[] = [];

/**
 * Takes files dropped anywhere on the page that no drop zone of its own takes.
 * {@link PageDropGuard} does the listening.
 */
export function usePageDrop(drop: PageDrop, enabled: boolean) {
  const ref = useLatestRef(drop);
  useEffect(() => {
    if (!enabled) return;
    targets.push(ref);
    return () => {
      targets.splice(targets.indexOf(ref), 1);
    };
  }, [enabled, ref]);
}

/** A page behind a dialog takes nothing: what is dropped there is a miss. */
const overlayOpen = () =>
  document.querySelector(
    "[data-slot=dialog-overlay],[data-slot=alert-dialog-overlay],[data-slot=sheet-overlay]"
  ) !== null;

const pageTarget = () => (overlayOpen() ? undefined : targets.at(-1)?.current);

const isOver = (event: DragEvent, selector: string) =>
  event.target instanceof Element && event.target.closest(selector) !== null;

/** Whether an event is a file drag that nothing under the pointer has taken. */
const unclaimed = (event: DragEvent) =>
  !event.defaultPrevented && !isOver(event, "input[type=file]");

/** An editor decides about a file as it lands, not while it is dragged over, so
 *  a drag over one has to be left alone for the drop to reach it. */
const EDITOR = "[contenteditable]:not([contenteditable=false])";

/**
 * Mounted once around the app: hands a file dropped outside every drop zone to
 * the page's own target ({@link usePageDrop}), and stops the browser opening
 * the file in the app's place when there is none.
 */
export function PageDropGuard() {
  const [label, setLabel] = useState<string | null>(null);

  useEffect(() => {
    // Chrome says a picture dragged off the page carries files too: a row's
    // cover art on its way elsewhere is nothing to import.
    let fromPage = false;
    const onDragStart = () => {
      fromPage = true;
    };
    // A drag that was stopped at the start ends in a `pointerup` instead.
    const onDragDone = () => {
      fromPage = false;
    };
    const carriesFiles = (event: DragEvent) =>
      !fromPage && (event.dataTransfer?.types.includes("Files") ?? false);

    const onDragOver = (event: DragEvent) => {
      if (!carriesFiles(event)) return;
      if (!unclaimed(event) || isOver(event, EDITOR)) {
        setLabel(null);
        return;
      }
      event.preventDefault();
      const target = pageTarget();
      event.dataTransfer!.dropEffect = target ? "copy" : "none";
      setLabel(target?.label ?? null);
    };
    const onDragLeave = (event: DragEvent) => {
      if (event.relatedTarget === null) setLabel(null);
    };
    const onDrop = (event: DragEvent) => {
      setLabel(null);
      if (!carriesFiles(event) || !unclaimed(event)) return;
      event.preventDefault();
      // The editor had its chance, and the page never offered to take it here.
      if (isOver(event, EDITOR)) return;
      const files = Array.from(event.dataTransfer!.files);
      if (files.length > 0) pageTarget()?.onFiles(files);
    };

    window.addEventListener("dragstart", onDragStart);
    window.addEventListener("dragend", onDragDone);
    window.addEventListener("pointerup", onDragDone);
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("dragleave", onDragLeave);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragstart", onDragStart);
      window.removeEventListener("dragend", onDragDone);
      window.removeEventListener("pointerup", onDragDone);
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("dragleave", onDragLeave);
      window.removeEventListener("drop", onDrop);
    };
  }, []);

  return (
    <AnimatePresence>
      {label !== null && (
        <m.div
          variants={OPTICAL}
          initial="hidden"
          animate="shown"
          exit="leaving"
          className="pointer-events-none fixed inset-2 z-40 flex items-center justify-center rounded-lg border-2 border-dashed border-art bg-[color-mix(in_oklab,var(--paper)_60%,transparent)]"
        >
          <span className="rounded-(--radius) border border-rule-strong bg-paper px-4 py-2.5 text-body text-ink shadow-overlay">
            {label}
          </span>
        </m.div>
      )}
    </AnimatePresence>
  );
}
