"use client";

import { forgetRejection } from "@/lib/machine-mutations";
import { Button } from "@workspace/ui/components/button";
import {
  Collapsible,
  CollapsibleChevron,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@workspace/ui/components/collapsible";
import { useId, useState } from "react";
import { useMachineMutation } from "./use-machine-mutation";

/** One thing the user told dit to leave alone: what to call it, and a longer form for a hover. */
export type RejectionEntry = {
  id: number;
  label: string;
  title?: string;
};

/**
 * What dit was told to ignore, folded under a heading that counts it, with a
 * line saying what ignoring does. Each entry's Stop ignoring is named after
 * the entry, so a screen reader hears more than the same words a dozen times
 * over. It asks nothing first: dit only looks at the file or folder again, and
 * it can be marked again the way it was.
 */
export function RejectionList({
  heading,
  hint,
  items,
  className,
}: {
  /** The list's title: "Files you told dit to ignore". */
  heading: string;
  /** What being on the list means. */
  hint: string;
  items: readonly RejectionEntry[];
  className?: string;
}) {
  const headingId = useId();
  const run = useMachineMutation();
  const [removing, setRemoving] = useState<number | null>(null);

  const remove = async (entry: RejectionEntry) => {
    setRemoving(entry.id);
    await run(
      forgetRejection(entry.id),
      `dit no longer ignores ${entry.label}`
    );
    setRemoving(null);
  };

  return (
    <Collapsible className={className}>
      <CollapsibleTrigger className="flex items-center gap-1.5 text-left text-small text-ink-soft motion-ink hover:text-ink coarse:min-h-11">
        <CollapsibleChevron />
        <span id={headingId}>{heading}</span>
        <span className="text-ink-faint tabular-nums">{items.length}</span>
      </CollapsibleTrigger>
      <CollapsibleContent className="pl-5">
        <p className="mt-1 max-w-[54ch] text-small text-pretty text-ink-faint">
          {hint}
        </p>
        <ul aria-labelledby={headingId} className="mt-1 flex flex-col">
          {items.map((entry) => (
            <li key={entry.id} className="flex items-center gap-3">
              <span
                title={entry.title}
                className="min-w-0 flex-1 text-small break-all text-ink-soft"
              >
                {entry.label}
              </span>
              <Button
                variant="ghost"
                size="sm"
                className="text-ink-soft hover:text-ink"
                disabled={removing === entry.id}
                aria-busy={removing === entry.id || undefined}
                aria-label={`Stop ignoring ${entry.label}`}
                onClick={() => void remove(entry)}
              >
                Stop ignoring
              </Button>
            </li>
          ))}
        </ul>
      </CollapsibleContent>
    </Collapsible>
  );
}
