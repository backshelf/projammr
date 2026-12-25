import { Skeleton } from "@workspace/ui/components/skeleton";
import { PAGE, SCROLL } from "@workspace/ui/lib/shell";
import { cn } from "@workspace/ui/lib/utils";

const PROJECT_ROWS = [
  { id: "project-1", title: "w-44", meta: "w-32" },
  { id: "project-2", title: "w-56", meta: "w-28" },
  { id: "project-3", title: "w-36", meta: "w-36" },
  { id: "project-4", title: "w-48", meta: "w-24" },
];

/** The projects list while `cachedMyProjects()` resolves. */
export default function Loading() {
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="min-h-11 md:hidden" aria-hidden />
      <div
        className={cn(SCROLL, PAGE, "min-h-0 flex-1")}
        role="status"
        aria-busy
        aria-label="Loading projects"
      >
        <div className="flex items-baseline justify-between gap-4 pt-(--gutter)">
          <Skeleton className="h-9 w-36" />
          <Skeleton className="h-8 w-32" />
        </div>
        <div className="flex flex-col gap-4">
          <div className="flex items-center gap-2">
            <Skeleton className="h-8 max-w-xs flex-1" />
            <Skeleton className="h-8 w-24" />
          </div>
          <div className="flex flex-col border-b border-rule">
            {PROJECT_ROWS.map((row) => (
              <div
                key={row.id}
                className="flex items-center gap-3.5 border-t border-rule py-3.5"
              >
                <Skeleton className="size-11 shrink-0 rounded-md" />
                <div className="flex min-w-0 flex-1 flex-col gap-2">
                  <Skeleton className={cn("h-4", row.title)} />
                  <Skeleton className={cn("h-3", row.meta)} />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
