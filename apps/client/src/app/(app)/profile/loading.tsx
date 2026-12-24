import { Skeleton } from "@workspace/ui/components/skeleton";
import { PAGE, SCROLL } from "@workspace/ui/lib/shell";
import { cn } from "@workspace/ui/lib/utils";

const SECTIONS = [
  { id: "email", heading: "w-28", field: "w-full max-w-sm" },
  { id: "password", heading: "w-32", field: "w-full max-w-sm" },
  { id: "devices", heading: "w-24", field: "w-full max-w-md" },
];

/** The profile page while session, account, heatmap, and instance reads resolve. */
export default function Loading() {
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="min-h-11 md:hidden" aria-hidden />
      <div
        className={cn(SCROLL, PAGE, "min-h-0 flex-1")}
        aria-busy
        aria-label="Loading profile"
      >
        <div className="flex flex-col pt-(--gutter)">
          <Skeleton className="h-3.5 w-16" />
          <Skeleton className="mt-3 h-9 w-32" />
          <Skeleton className="mt-2.5 h-4 w-full max-w-80" />
        </div>
        <div className="flex flex-col">
          <div className="flex flex-col gap-5 py-5">
            <Skeleton className="h-3.5 w-20" />
            <div className="flex items-center gap-4">
              <Skeleton className="size-16 shrink-0 rounded-full" />
              <div className="flex flex-col gap-2">
                <Skeleton className="h-8 w-28" />
                <Skeleton className="h-3 w-44" />
              </div>
            </div>
            <div className="flex flex-col gap-2">
              <Skeleton className="h-3.5 w-16" />
              <Skeleton className="h-9 w-full max-w-sm" />
            </div>
          </div>
          {SECTIONS.map((section) => (
            <div
              key={section.id}
              className="flex flex-col gap-3 border-t border-rule py-5"
            >
              <Skeleton className={cn("h-3.5", section.heading)} />
              <Skeleton className="h-3 w-full max-w-72" />
              <Skeleton className={cn("mt-1 h-9", section.field)} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
