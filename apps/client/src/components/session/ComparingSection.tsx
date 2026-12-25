"use client";

import { Button } from "@workspace/ui/components/button";
import { SectionHead } from "@workspace/ui/components/layout/section-head";
import { useEffect, useRef, type CSSProperties, type ReactNode } from "react";

/**
 * Whether the reader is somewhere the comparison would be in the way of: the
 * ruler and the branch graph above it, which keep the keyboard for their own
 * keys, or the pickers inside it.
 */
function readingAbove(section: HTMLElement): boolean {
  const active = document.activeElement;
  if (!active || active.contains(section)) return false;
  return (
    section.contains(active) ||
    (section.compareDocumentPosition(active) &
      Node.DOCUMENT_POSITION_PRECEDING) !==
      0
  );
}

/**
 * The comparison a history shows above its log. A compare chosen in the log
 * brings this section into view and gives it focus, since the row pressed may
 * be screens further down; "Back to log" returns to that row. `compareKey`
 * names the pair of saves, so a different pair counts as a comparison started.
 */
export function ComparingSection({
  compareKey,
  style,
  children,
}: {
  compareKey: string;
  style?: CSSProperties;
  children: ReactNode;
}) {
  const ref = useRef<HTMLElement>(null);

  useEffect(() => {
    const section = ref.current;
    if (!section || readingAbove(section)) return;
    section.scrollIntoView({ block: "start" });
    section.focus({ preventScroll: true });
  }, [compareKey]);

  const backToLog = () => {
    const row = document.querySelector<HTMLElement>('[data-compare-end="to"]');
    if (!row) return;
    row.scrollIntoView({ block: "center" });
    row
      .querySelector<HTMLElement>("a[href], button")
      ?.focus({ preventScroll: true });
  };

  return (
    <section
      ref={ref}
      tabIndex={-1}
      aria-label="Comparing"
      style={style}
      className="scroll-mt-4 outline-none"
    >
      <SectionHead
        action={
          <Button type="button" variant="ghost" size="xs" onClick={backToLog}>
            Back to log
          </Button>
        }
      >
        COMPARING
      </SectionHead>
      {children}
    </section>
  );
}
