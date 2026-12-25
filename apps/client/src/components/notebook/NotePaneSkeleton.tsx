import { Skeleton } from "@workspace/ui/components/skeleton";
import { cn } from "@workspace/ui/lib/utils";

const BODY_LINES = [
  { id: "line-1", width: "w-full max-w-xl" },
  { id: "line-2", width: "w-11/12 max-w-lg" },
  { id: "line-3", width: "w-4/5 max-w-md" },
  { id: "line-4", width: "w-full max-w-xl" },
  { id: "line-5", width: "w-3/4 max-w-sm" },
];

/**
 * Right-pane skeleton inside `NotebookShell` matching `NotebookNote`'s slim
 * sticky header and document editor column while a note loads.
 */
export function NotePaneSkeleton({ label }: { label: string }) {
  return (
    <div
      className="flex min-h-full w-full max-w-full flex-col px-(--gutter) pb-[calc(var(--dock,0px)+var(--keyboard,0px)+var(--accessory-bar,0px))] md:pb-[calc(2.75rem+var(--dock,0px)+var(--keyboard,0px)+var(--accessory-bar,0px))]"
      role="status"
      aria-busy
      aria-label={label}
    >
      <div className="-mx-(--gutter) flex min-h-11 items-center justify-between gap-3 border-b border-rule px-(--gutter) py-2">
        <Skeleton className="h-4 w-24" />
        <div className="ml-auto flex shrink-0 items-center gap-2">
          <Skeleton className="h-4 w-14" />
          <Skeleton className="size-7" />
        </div>
      </div>
      <div className="mx-auto mt-8 flex w-full max-w-(--column) flex-col gap-4">
        <Skeleton className="h-8 w-64 max-w-full" />
        <div className="mt-2 flex flex-col gap-3">
          {BODY_LINES.map((line) => (
            <Skeleton key={line.id} className={cn("h-4", line.width)} />
          ))}
        </div>
      </div>
    </div>
  );
}
