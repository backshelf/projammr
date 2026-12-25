"use client";

import { useRailCollapsed } from "@/components/layout/rail-state";
import { BODY, CANVAS, MASTHEAD_AREA } from "@/components/layout/shell";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { cn } from "@workspace/ui/lib/utils";

const PRIMARY_ROWS = [
  { id: "row-1", title: "w-48", meta: "w-28" },
  { id: "row-2", title: "w-64", meta: "w-24" },
  { id: "row-3", title: "w-40", meta: "w-32" },
  { id: "row-4", title: "w-56", meta: "w-20" },
];

const RAIL_FIELDS = [
  { id: "rail-1", label: "w-14", value: "w-24" },
  { id: "rail-2", label: "w-16", value: "w-20" },
  { id: "rail-3", label: "w-12", value: "w-28" },
  { id: "rail-4", label: "w-20", value: "w-16" },
];

/**
 * Entity canvas skeleton matching `CANVAS` + `MASTHEAD_AREA` + `BODY` + right
 * rail while a project or nested entity page resolves on the server.
 */
export function EntityPageSkeleton({
  label,
  showCover = false,
}: {
  label: string;
  showCover?: boolean;
}) {
  const railCollapsed = useRailCollapsed();

  return (
    <div
      className={cn(CANVAS, "h-full w-full max-w-full overflow-y-auto")}
      data-rail-collapsed={railCollapsed ? "true" : undefined}
      role="status"
      aria-busy
      aria-label={label}
    >
      <div
        className={cn(
          MASTHEAD_AREA,
          "flex flex-col pt-(--gutter) pr-[max(var(--gutter),env(safe-area-inset-right))] pb-6 pl-[max(var(--gutter),env(safe-area-inset-left))] phone:pt-4"
        )}
      >
        <div className="mx-auto flex w-full max-w-(--column) flex-col gap-4">
          <Skeleton className="h-3 w-36" />
          <div className="flex items-end gap-5">
            {showCover && (
              <Skeleton className="size-24 shrink-0 rounded-md phone:size-16" />
            )}
            <div className="flex min-w-0 flex-1 flex-col gap-2.5">
              <Skeleton className="h-3 w-16" />
              <Skeleton className="h-9 w-64 max-w-full" />
              <Skeleton className="h-3.5 w-48 max-w-full" />
            </div>
          </div>
        </div>
      </div>

      <div className={BODY}>
        <div className="flex flex-col gap-3">
          <Skeleton className="h-3.5 w-24" />
          <Skeleton className="h-4 w-full max-w-xl" />
          <Skeleton className="h-4 w-4/5 max-w-lg" />
        </div>

        <div className="flex flex-col">
          <Skeleton className="mb-3.5 h-3.5 w-28" />
          <div className="flex flex-col">
            {PRIMARY_ROWS.map((row) => (
              <div
                key={row.id}
                className="flex items-center justify-between gap-4 border-t border-rule py-3.5"
              >
                <Skeleton className={cn("h-4", row.title)} />
                <Skeleton className={cn("h-3.5 shrink-0", row.meta)} />
              </div>
            ))}
          </div>
        </div>
      </div>

      <aside
        aria-hidden
        data-collapsed={railCollapsed ? "true" : undefined}
        className={cn(
          "relative z-3 border-l border-rule bg-paper-sunk/60 px-4 py-4 [grid-area:rail] stack:border-t stack:border-b stack:border-l-0 stack:px-[max(var(--gutter),env(safe-area-inset-left))]",
          railCollapsed && "hidden stack:block"
        )}
      >
        <div className="flex flex-col gap-5">
          <div className="flex flex-col gap-2">
            <Skeleton className="h-4 w-32" />
            <Skeleton className="h-3 w-20" />
          </div>
          <div className="grid grid-cols-2 gap-4 border-t border-rule pt-4 stack:grid-cols-4">
            {RAIL_FIELDS.map((field) => (
              <div key={field.id} className="flex flex-col gap-2">
                <Skeleton className={cn("h-2.5", field.label)} />
                <Skeleton className={cn("h-3.5", field.value)} />
              </div>
            ))}
          </div>
        </div>
      </aside>
    </div>
  );
}
