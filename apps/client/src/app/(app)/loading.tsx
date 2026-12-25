import { Skeleton } from "@workspace/ui/components/skeleton";

/** The app root while session and landing redirect target resolve. */
export default function Loading() {
  return (
    <div
      className="grid h-full min-h-full place-items-center overflow-y-auto pt-[calc(var(--gutter)+env(safe-area-inset-top))] pr-[calc(var(--gutter)+env(safe-area-inset-right))] pb-[calc(var(--gutter)+max(env(safe-area-inset-bottom),var(--dock,0px))+var(--keyboard,0px))] pl-[calc(var(--gutter)+env(safe-area-inset-left))] [[data-offline]_&]:pt-(--gutter)"
      role="status"
      aria-busy
      aria-label="Loading"
    >
      <div className="flex w-full max-w-sm flex-col items-center gap-5">
        <Skeleton className="h-7 w-28" />
        <Skeleton className="h-4 w-48" />
      </div>
    </div>
  );
}
