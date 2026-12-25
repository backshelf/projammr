import { Skeleton } from "@workspace/ui/components/skeleton";

/** The invite page while session, preview, and instance reads resolve. */
export default function Loading() {
  return (
    <div
      className="grid h-full min-h-full place-items-center overflow-y-auto bg-paper-sunk pt-[calc(var(--gutter)+env(safe-area-inset-top))] pr-[calc(var(--gutter)+env(safe-area-inset-right))] pb-[calc(var(--gutter)+max(env(safe-area-inset-bottom),var(--dock,0px))+var(--keyboard,0px))] pl-[calc(var(--gutter)+env(safe-area-inset-left))] [[data-offline]_&]:pt-(--gutter)"
      role="status"
      aria-busy
      aria-label="Loading invite"
    >
      <div className="flex w-full max-w-sm flex-col items-center gap-6">
        <Skeleton className="h-7 w-28" />
        <div className="flex w-full flex-col items-center gap-2.5">
          <Skeleton className="h-7 w-52" />
          <Skeleton className="h-4 w-full max-w-64" />
          <Skeleton className="h-4 w-44" />
        </div>
        <Skeleton className="h-10 w-full" />
      </div>
    </div>
  );
}
