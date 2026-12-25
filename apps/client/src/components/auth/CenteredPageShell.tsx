import { cn } from "@workspace/ui/lib/utils";
import { BrandMark } from "@/components/brand/BrandMark";

/**
 * The centred, sidebar-less page shown before the app proper: the sign-in
 * screen, a bare token (an invite, a share link), and anything else that has
 * to say its piece without a sidebar. A title, a line of body copy, and
 * whatever the flow needs underneath.
 */
export function CenteredPageShell({
  title,
  body,
  children,
  wide,
  inShell,
  topStrip,
}: {
  title: string;
  /** Omitted for a state, such as an error boundary, whose copy has no body line. */
  body?: React.ReactNode;
  children?: React.ReactNode;
  /** Wider content column, for a share page's track list and player. */
  wide?: boolean;
  /** Sits inside a page area that already has its own shell (a project's), so it drops the logo and the sunk background. */
  inShell?: boolean;
  /** Optional top strip (e.g. `TopStrip` or `ShareBackBar`) rendered above the centered content; when present, the strip owns top safe-area padding so it does not double up. */
  topStrip?: React.ReactNode;
}) {
  const content = (
    <div
      className={cn(
        "flex w-full flex-col items-center gap-6 text-center",
        wide ? "max-w-2xl" : "max-w-sm"
      )}
    >
      {!inShell && <BrandMark />}
      <div>
        <h1 className={"font-heading text-subtitle/[1.1] text-ink"}>{title}</h1>
        {body && (
          <p
            className={
              "mx-auto mt-2 max-w-[34ch] text-body text-balance text-ink-soft"
            }
          >
            {body}
          </p>
        )}
      </div>
      {children}
    </div>
  );

  if (topStrip) {
    return (
      <div
        className={cn(
          "flex h-full min-h-0 flex-col",
          !inShell && "bg-paper-sunk"
        )}
      >
        {topStrip}
        <div
          className={cn(
            "grid min-h-0 flex-1 place-items-center overflow-y-auto pt-(--gutter) pr-[calc(var(--gutter)+env(safe-area-inset-right))] pb-[calc(var(--gutter)+max(env(safe-area-inset-bottom),var(--dock,0px))+var(--keyboard,0px))] pl-[calc(var(--gutter)+env(safe-area-inset-left))]",
            !inShell && "bg-paper-sunk"
          )}
        >
          {content}
        </div>
      </div>
    );
  }

  return (
    <div
      className={cn(
        // The four paddings are written out rather than an override on
        // `p-(--gutter)`: tailwind-merge drops a `pt-` that a later `p-`
        // covers, and the status bar / home indicator / landscape cutouts sit
        // at the viewport edges. When `OfflineBanner` is visible above, it
        // already absorbs the top safe-area inset.
        "grid h-full min-h-full place-items-center overflow-y-auto pt-[calc(var(--gutter)+env(safe-area-inset-top))] pr-[calc(var(--gutter)+env(safe-area-inset-right))] pb-[calc(var(--gutter)+max(env(safe-area-inset-bottom),var(--dock,0px))+var(--keyboard,0px))] pl-[calc(var(--gutter)+env(safe-area-inset-left))] [[data-offline]_&]:pt-(--gutter)",
        !inShell && "bg-paper-sunk"
      )}
    >
      {content}
    </div>
  );
}
