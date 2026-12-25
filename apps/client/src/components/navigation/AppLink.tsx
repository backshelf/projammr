"use client";

import { cn } from "@workspace/ui/lib/utils";
import Link, { useLinkStatus } from "next/link";
import * as nextNavigation from "next/navigation";
import { useRef, type ComponentProps } from "react";
import { holdOffline } from "./hold-offline";

/** Carries the link's pending state into the DOM, where the anchor's style reads it with `:has()`. */
function PendingMark() {
  const { pending } = useLinkStatus();
  return <span hidden data-pending={pending ? "" : undefined} />;
}

type LinkProps = ComponentProps<typeof Link>;

type AppLinkProps = Omit<LinkProps, "prefetch"> & {
  /**
   * Defaults to `false` so long lists do not trigger viewport prefetch floods.
   * Pass `"intent"` on primary navigation links to warm the target route once
   * on pointer hover or keyboard focus, or a standard `next/link` prefetch value.
   */
  prefetch?: LinkProps["prefetch"] | "intent";
};

function useOptionalRouter() {
  if (typeof nextNavigation.useRouter !== "function") return null;
  try {
    return nextNavigation.useRouter();
  } catch {
    return null;
  }
}

function IntentAppLink({
  children,
  className,
  href,
  onClick,
  onFocus,
  onMouseEnter,
  onPointerEnter,
  ...props
}: Omit<LinkProps, "prefetch">) {
  const router = useOptionalRouter();
  const prefetchedHrefRef = useRef<string | null>(null);

  const warm = () => {
    if (typeof href !== "string") return;
    if (prefetchedHrefRef.current === href) return;
    prefetchedHrefRef.current = href;
    router?.prefetch?.(href);
  };

  return (
    <Link
      {...props}
      href={href}
      prefetch={false}
      className={cn("link-pending", className)}
      onClick={(event) => {
        if (!holdOffline(event)) onClick?.(event);
      }}
      onPointerEnter={(event) => {
        if (event.pointerType !== "touch") warm();
        onPointerEnter?.(event);
      }}
      onMouseEnter={(event) => {
        warm();
        onMouseEnter?.(event);
      }}
      onFocus={(event) => {
        warm();
        onFocus?.(event);
      }}
    >
      {children}
      <PendingMark />
    </Link>
  );
}

/**
 * The one link component the client uses. A navigation that is still pending
 * after 100ms fades the link's own content to the soft ink and pulses it
 * gently until the page lands; a fast navigation shows nothing. Accepts
 * `next/link`'s props plus `prefetch="intent"` for hover/focus route warming.
 * With no connection a click keeps the page and says so (`holdOffline`).
 */
export function AppLink({
  children,
  className,
  prefetch = false,
  onClick,
  ...props
}: AppLinkProps) {
  if (prefetch === "intent") {
    return (
      <IntentAppLink {...props} onClick={onClick} className={className}>
        {children}
      </IntentAppLink>
    );
  }

  return (
    <Link
      {...props}
      prefetch={prefetch}
      className={cn("link-pending", className)}
      onClick={(event) => {
        if (!holdOffline(event)) onClick?.(event);
      }}
    >
      {children}
      <PendingMark />
    </Link>
  );
}
