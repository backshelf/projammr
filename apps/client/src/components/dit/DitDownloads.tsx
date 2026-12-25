"use client";

import { useDitPlatform } from "@/hooks/use-dit-platform";
import { Download } from "@backshelf/icons";
import { Button } from "@workspace/ui/components/button";
import { DIT_DOWNLOADS } from "@workspace/ui/lib/site";

/**
 * dit's installers: the one for this computer first, as a button with what it
 * needs to run, and the other platforms as links. On a phone, or before the
 * browser has said what it is, no platform leads.
 */
export function DitDownloads() {
  const platform = useDitPlatform();
  const own = DIT_DOWNLOADS.find(({ id }) => id === platform);
  const others = DIT_DOWNLOADS.filter((download) => download !== own);

  return (
    <div className="flex flex-col items-start gap-2">
      {own ? (
        <>
          <Button asChild>
            <a href={own.href}>
              <Download data-icon="inline-start" />
              {own.label}
            </a>
          </Button>
          <p className="text-small text-pretty text-ink-soft">
            {own.requirements}. {own.note}
          </p>
        </>
      ) : (
        <p className="text-small text-pretty text-ink-soft">
          dit runs on the computer you make music on. Pick the one you use:
        </p>
      )}
      <ul className="flex flex-wrap items-center gap-x-4 gap-y-1 text-small">
        {[
          ...(own?.secondary ? [own.secondary] : []),
          ...others.map(({ asset, href, platform: label }) => ({
            asset,
            href,
            label: own ? `dit for ${label}` : label,
          })),
        ].map(({ asset, href, label }) => (
          <li key={asset}>
            <a
              href={href}
              className="text-ink underline decoration-rule underline-offset-4 motion-ink hover:decoration-ink-soft focus-visible:decoration-ink coarse:inline-flex coarse:min-h-11 coarse:items-center"
            >
              {label}
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}
