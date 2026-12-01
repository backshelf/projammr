"use client";
import { keyedByContent } from "@workspace/ui/lib/keyed";

import type { Crumb } from "@/lib/utils";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbSeparator,
} from "@workspace/ui/components/breadcrumb";
import { useArrival } from "@workspace/ui/components/motion/arrival";
import { m } from "@workspace/ui/lib/motion";
import { cn } from "@workspace/ui/lib/utils";

import { AppLink } from "@/components/navigation/AppLink";

export const Breadcrumbs = ({ crumbs }: { crumbs: Crumb[] }) => {
  const hideLeafOnPhone = crumbs.length > 1;
  const trail = keyedByContent(crumbs, (crumb) => crumb.href).flatMap(
    ({ key, item: crumb }, index) => {
      const isPhoneHiddenLeaf = hideLeafOnPhone && index === crumbs.length - 1;
      const leafHideClass = isPhoneHiddenLeaf ? "phone:hidden" : undefined;

      return [
        ...(index > 0
          ? [
              <BreadcrumbSeparator
                key={`${key}-sep`}
                className={cn("text-ink/45", leafHideClass)}
              >
                /
              </BreadcrumbSeparator>,
            ]
          : []),
        <BreadcrumbItem key={key} className={leafHideClass}>
          <BreadcrumbLink asChild>
            <AppLink
              href={crumb.href}
              // Keep the link's visual line-height tight so wrapped trails
              // never open giant vertical gaps; expand the touch hit area
              // vertically with a pseudo-element instead.
              className="relative leading-snug coarse:after:absolute coarse:after:-inset-x-1 coarse:after:-inset-y-2.5"
            >
              {crumb.label.toUpperCase()}
            </AppLink>
          </BreadcrumbLink>
        </BreadcrumbItem>,
      ];
    }
  );

  return (
    <Breadcrumb
      asChild
      className={cn(
        // The trail takes its left edge from the head it sits in, which is the
        // title's, rather than centring a measure of its own.
        "mb-3 flex flex-wrap items-center phone:mb-2",
        "text-micro text-ink"
      )}
    >
      <m.nav {...useArrival("crumbs")}>
        <BreadcrumbList className="gap-x-1.5 gap-y-1 text-micro leading-snug text-ink/85 [text-shadow:0_1px_6px_color-mix(in_oklab,var(--paper)_82%,transparent)]">
          {trail}
        </BreadcrumbList>
      </m.nav>
    </Breadcrumb>
  );
};
