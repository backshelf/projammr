"use client";

import { useCommandPalette } from "@/components/command-palette/command-palette-context";
import { useDockArt, useDockProjectRole } from "@/components/dock/DockContext";
import { dockTabs, type Tab, type TabContext } from "@/components/dock/tabs";
import { AppLink } from "@/components/navigation/AppLink";
import { useLongPress } from "@/hooks/use-long-press";
import { useProjectRole } from "@/hooks/use-project-role";
import { useTabContext } from "@/hooks/use-tab-context";
import { useShellPolicy } from "@/lib/policies/provider";
import type { DockTabId } from "@/lib/policies/shell";
import { roleSatisfies } from "@/lib/roles";
import { useHaptics } from "@workspace/ui/components/haptics";
import { LayoutGroup, m, SPRING } from "@workspace/ui/lib/motion";
import { LABEL } from "@workspace/ui/lib/shell";
import { cn } from "@workspace/ui/lib/utils";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState, type MouseEvent } from "react";

const OPTIMISTIC_TIMEOUT_MS = 4000;

function prefersReducedMotion(): boolean {
  if (typeof document === "undefined" || typeof window === "undefined") {
    return false;
  }
  const override = document.documentElement.dataset.motion;
  if (override === "reduce") return true;
  if (override === "full") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Smoothly scrolls the active page scroll container (`ScrollRoot` or
 * `ArtProvider`, marked by `useScrollRestoration`) back to top.
 */
function scrollActiveContainerToTop(): boolean {
  if (typeof document === "undefined") return false;
  const scope = document.getElementById("main-content") ?? document;
  const candidates = Array.from(
    scope.querySelectorAll<HTMLElement>("[data-scroll-root]")
  ).filter(
    (el) => !el.hidden && window.getComputedStyle(el).display !== "none"
  );

  if (candidates.length === 0) return false;

  const target =
    candidates.find((el) => el.scrollTop > 0) ??
    candidates[candidates.length - 1]!;
  const behavior: ScrollBehavior = prefersReducedMotion()
    ? "instant"
    : "smooth";
  if (typeof target.scrollTo === "function") {
    target.scrollTo({ top: 0, behavior });
  } else {
    target.scrollTop = 0;
  }
  return true;
}

/**
 * The phone's primary navigation: one row of tabs across the bottom of a
 * project, `/projects`, the notebook or the settings hub. Anywhere else there
 * is nothing to navigate between, so the bar is absent rather than empty.
 */
export function TabBar() {
  const rawContext = useTabContext();
  const localRole = useProjectRole();
  const bridgedRole = useDockProjectRole();
  const artStyle = useDockArt();
  const tabs = dockTabs(useShellPolicy().dockTabs);
  const [pending, setPending] = useState<{
    id: DockTabId;
    fromPathname: string;
  } | null>(null);

  const pathname = rawContext?.pathname ?? null;
  const optimisticId =
    pending !== null && pending.fromPathname === pathname ? pending.id : null;

  useEffect(() => {
    if (optimisticId === null) return;
    const timer = window.setTimeout(
      () => setPending(null),
      OPTIMISTIC_TIMEOUT_MS
    );
    return () => window.clearTimeout(timer);
  }, [optimisticId]);

  if (!rawContext) return null;

  const canEdit =
    localRole?.can("editor") ??
    (bridgedRole != null &&
      bridgedRole.projectId === rawContext.projectId &&
      roleSatisfies(bridgedRole.role, "editor"));
  const context: TabContext = { ...rawContext, canEdit };

  return (
    <nav
      data-slot={"tabbar"}
      aria-label={"Sections"}
      style={artStyle ?? undefined}
      className={"flex h-(--tabbar-height) border-t border-rule bg-paper-sunk"}
    >
      <LayoutGroup id={"tabbar"}>
        {tabs.map((tab) => (
          <TabItem
            key={tab.id}
            tab={tab}
            context={context}
            optimisticId={optimisticId}
            onPressTab={(id) =>
              setPending({ id, fromPathname: context.pathname })
            }
          />
        ))}
      </LayoutGroup>
    </nav>
  );
}

function TabItem({
  tab,
  context,
  optimisticId,
  onPressTab,
}: {
  tab: Tab;
  context: TabContext;
  optimisticId: DockTabId | null;
  onPressTab: (id: DockTabId) => void;
}) {
  const { open, setOpen, preload } = useCommandPalette();
  const haptic = useHaptics();
  const router = useRouter();
  const routeActive = tab.isActive(context);
  const active = optimisticId !== null ? tab.id === optimisticId : routeActive;

  const shortcut =
    tab.kind === "link" ? (tab.longPressHref?.(context) ?? null) : null;
  const followShortcut = useCallback(() => {
    if (shortcut !== null) router.push(shortcut);
  }, [router, shortcut]);
  const { handlers: longPress, pressing } = useLongPress(followShortcut);

  const body = (
    <>
      {/* The lit tab is marked at the bar's own edge, so the mark reads as part
          of the hairline rather than as a badge on the icon. */}
      {active && (
        <m.span
          layoutId={"tabbar-mark"}
          transition={SPRING.control}
          aria-hidden
          className={"absolute inset-x-0 top-0 h-0.5 bg-art"}
        />
      )}
      <span className={"relative inline-flex"}>
        <tab.icon
          className={"size-5 motion-press group-active/tab:scale-[0.98]"}
        />
        {shortcut !== null && (
          <span
            aria-hidden
            data-slot={"tab-shortcut-hint"}
            className={
              "absolute -top-0.5 -right-1 size-1 rounded-full bg-ink-faint"
            }
          />
        )}
      </span>
      <span
        className={cn(LABEL, "max-w-full truncate px-0.5 tracking-[0.04em]")}
      >
        {tab.label}
      </span>
    </>
  );

  const className = cn(
    "group/tab relative flex min-h-11 flex-1 flex-col items-center justify-center gap-0.5 select-none [-webkit-touch-callout:none]",
    active ? "text-ink" : "text-ink-soft",
    shortcut !== null && "motion-settle data-pressing:scale-[0.95]"
  );

  if (tab.kind === "palette") {
    return (
      <button
        type={"button"}
        className={className}
        aria-haspopup={"dialog"}
        aria-expanded={open}
        onFocus={() => preload()}
        onClick={() => {
          haptic();
          setOpen(true);
        }}
      >
        {body}
      </button>
    );
  }

  const href = tab.href(context);
  if (href === null) return null;

  const handleClick = (event: MouseEvent<HTMLAnchorElement>) => {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }

    if (routeActive && href === context.pathname) {
      event.preventDefault();
      if (scrollActiveContainerToTop()) haptic();
      return;
    }

    if (!routeActive) {
      onPressTab(tab.id);
      haptic();
    }
  };

  return (
    <AppLink
      href={href}
      className={className}
      data-pressing={shortcut !== null && pressing ? true : undefined}
      aria-description={shortcut !== null ? "Hold for quick jump" : undefined}
      {...(shortcut !== null ? longPress : {})}
      onClick={handleClick}
      aria-current={active ? "page" : undefined}
    >
      {body}
    </AppLink>
  );
}
