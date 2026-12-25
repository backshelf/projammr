import { type PageSection, shownSections } from "@/lib/policies/shell";
import { Fragment, type ReactNode } from "react";

/** Two columns where both fit at a readable width, one where they do not; an
 *  odd last section takes the whole row. */
const PAIRED = [
  "grid grid-cols-[repeat(auto-fit,minmax(min(100%,max(22rem,34%)),1fr))] items-start gap-x-10 gap-y-11 phone:gap-y-8",
  "empty:hidden *:min-w-0 [&>:last-child:nth-child(odd)]:col-span-full",
].join(" ");

/**
 * A page's sections in the order its section list gives, those the list hides
 * left out. The page hands every section it has, by id; the list (the shell
 * policy's, for that page) decides which show and where. Sections named in
 * `paired` are short enough to share a row, and do where the list puts them next
 * to each other.
 */
export function PageSections<Id extends string>({
  order,
  sections,
  paired = [],
}: {
  order: readonly PageSection<Id>[];
  sections: Record<Id, ReactNode>;
  paired?: readonly Id[];
}) {
  const runs: Id[][] = [];
  for (const { id } of shownSections(order)) {
    const run = runs.at(-1);
    const before = run?.at(-1);
    if (
      run &&
      before !== undefined &&
      paired.includes(before) &&
      paired.includes(id)
    ) {
      run.push(id);
    } else {
      runs.push([id]);
    }
  }
  return runs.map((run) => {
    const content = run.map((id) => (
      <Fragment key={id}>{sections[id]}</Fragment>
    ));
    const key = run.join(" ");
    return run.length === 1 ? (
      <Fragment key={key}>{content}</Fragment>
    ) : (
      <div key={key} data-slot="paired-sections" className={PAIRED}>
        {content}
      </div>
    );
  });
}
