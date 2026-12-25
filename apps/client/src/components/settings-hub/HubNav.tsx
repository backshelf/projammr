"use client";

import { AppLink } from "@/components/navigation/AppLink";
import { SettingsTabNav } from "@/components/settings/SettingsTabNav";
import { ChevronDown, ChevronRight } from "@backshelf/icons";
import type { SettingSection } from "@workspace/settings";
import { Button } from "@workspace/ui/components/button";
import { ResponsivePicker } from "@workspace/ui/components/responsive-picker";
import { LABEL } from "@workspace/ui/lib/shell";
import { cn } from "@workspace/ui/lib/utils";
import { useRouter } from "next/navigation";
import { useState } from "react";

/** A section as the nav lists it. */
export type HubNavSection = {
  id: SettingSection;
  label: string;
  detail?: string;
  href: string;
  /** Its pages, the advanced ones last. */
  entries: HubNavEntry[];
};

type HubNavEntry = {
  id: string;
  label: string;
  href: string;
  /** Folded under "Advanced" until opened. */
  advanced: boolean;
};

/** Where the page is: its section, and the group or pane it shows. */
export type HubPlace = { section: SettingSection; entry: string };

function EntryLinks({
  entries,
  here,
  onNavigate,
}: {
  entries: readonly HubNavEntry[];
  /** The page being shown, when it is one of the section's. */
  here: string | null;
  onNavigate?: () => void;
}) {
  return entries.map((entry) => (
    <li key={entry.id}>
      <AppLink
        href={entry.href}
        prefetch="intent"
        onClick={onNavigate}
        aria-current={entry.id === here ? "page" : undefined}
        className={cn(
          "-ml-px block border-l py-1 pl-3 text-small motion-ink coarse:py-2.5",
          entry.id === here
            ? "border-ink text-ink"
            : "border-transparent text-ink-soft hover:text-ink"
        )}
      >
        {entry.label}
      </AppLink>
    </li>
  ));
}

/** A section's pages along a hairline, its advanced ones behind a head that opens them. */
function SectionEntries({
  entries,
  here,
  onNavigate,
}: {
  entries: readonly HubNavEntry[];
  here: string | null;
  onNavigate?: () => void;
}) {
  const plain = entries.filter(({ advanced }) => !advanced);
  const advanced = entries.filter((entry) => entry.advanced);
  const [opened, setOpened] = useState(false);
  // The page being shown is always in sight.
  const open = opened || advanced.some(({ id }) => id === here);

  return (
    <ul className="mt-2 flex flex-col border-l border-rule">
      <EntryLinks entries={plain} here={here} onNavigate={onNavigate} />
      {advanced.length > 0 && (
        <li>
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpened(!open)}
            className="flex w-full cursor-pointer items-center gap-1 rounded-sm py-1 pl-3 text-left text-small text-ink-faint motion-ink hover:text-ink focus-visible:ring-2 focus-visible:ring-art focus-visible:outline-hidden coarse:py-2.5"
          >
            Advanced
            <ChevronRight
              aria-hidden
              className={cn("size-3 motion-move", open && "rotate-90")}
            />
          </button>
        </li>
      )}
      {open && (
        <EntryLinks entries={advanced} here={here} onNavigate={onNavigate} />
      )}
    </ul>
  );
}

/**
 * The hub's sections and the pages in each. On a desktop a column: each
 * section's label, with its pages collapsible along a hairline and the active
 * section open by default. On a phone a row of scope tabs, plus a sheet of the
 * current scope's pages. A section with a single page lists none: its label
 * is the page.
 */
export function HubNav({
  sections,
  place,
  onNavigate,
}: {
  sections: readonly HubNavSection[];
  place: HubPlace;
  onNavigate?: () => void;
}) {
  const router = useRouter();
  const [seenSection, setSeenSection] = useState(place.section);
  const [expanded, setExpanded] = useState<Record<string, boolean>>(() => ({
    [place.section]: true,
  }));

  if (seenSection !== place.section) {
    setSeenSection(place.section);
    setExpanded((prev) =>
      prev[place.section] ? prev : { ...prev, [place.section]: true }
    );
  }

  const current = sections.find(({ id }) => id === place.section);
  const activeEntry = current?.entries.find(({ id }) => id === place.entry);
  const hasJumpEntries = Boolean(current && current.entries.length > 1);

  return (
    <>
      <nav aria-label="Settings" className="flex flex-col gap-5 phone:hidden">
        {sections.map((section) => {
          const open = section.id === place.section;
          const isExpanded = expanded[section.id] ?? open;
          const hasEntries = section.entries.length > 1;

          return (
            <div key={section.id} className="flex min-w-0 flex-col">
              <div className="flex items-center justify-between gap-2">
                <AppLink
                  href={section.href}
                  prefetch="intent"
                  onClick={onNavigate}
                  aria-current={open && !hasEntries ? "page" : undefined}
                  className={cn(
                    LABEL,
                    "min-w-0 flex-1 py-1 motion-ink coarse:py-2.5",
                    open ? "text-ink" : "text-ink-soft hover:text-ink"
                  )}
                >
                  {section.label}
                </AppLink>
                {hasEntries && (
                  <button
                    type="button"
                    aria-expanded={isExpanded}
                    aria-label={`${isExpanded ? "Collapse" : "Expand"} ${section.label} pages`}
                    onClick={() =>
                      setExpanded((prev) => ({
                        ...prev,
                        [section.id]: !(prev[section.id] ?? open),
                      }))
                    }
                    className="relative grid size-6 shrink-0 cursor-pointer place-items-center rounded-sm text-ink-faint motion-ink hover:text-ink focus-visible:ring-2 focus-visible:ring-art focus-visible:outline-hidden coarse:after:absolute coarse:after:-inset-2"
                  >
                    <ChevronRight
                      aria-hidden
                      className={cn(
                        "size-3.5 motion-move",
                        isExpanded && "rotate-90"
                      )}
                    />
                  </button>
                )}
              </div>
              {section.detail && (
                <span className="truncate text-micro text-ink-soft">
                  {section.detail}
                </span>
              )}
              {hasEntries && isExpanded && (
                <SectionEntries
                  entries={section.entries}
                  here={open ? place.entry : null}
                  onNavigate={onNavigate}
                />
              )}
            </div>
          );
        })}
      </nav>
      <div className="hidden phone:block">
        <SettingsTabNav
          activeTab={place.section}
          tabs={sections.map(({ id, label, href }) => ({ id, label, href }))}
          className={hasJumpEntries ? "mb-3" : undefined}
        />
        {hasJumpEntries && current && (
          <ResponsivePicker
            title={`${current.label} settings`}
            options={current.entries.map((entry) => ({
              value: entry.id,
              label: entry.label,
              ...(entry.advanced ? { description: "Advanced" } : {}),
            }))}
            value={place.entry}
            searchable={current.entries.length > 6}
            searchPlaceholder="Find a page…"
            onSelect={(id) => {
              const target = current.entries.find((entry) => entry.id === id);
              if (!target) return;
              onNavigate?.();
              if (target.id !== place.entry) router.push(target.href);
            }}
            trigger={
              <Button
                type="button"
                variant="outline"
                className="mb-6 flex min-h-11 w-full items-center justify-between gap-2 px-3 font-normal text-ink-soft"
              >
                <span className="min-w-0 truncate">
                  {current.label}
                  {activeEntry && (
                    <span className="text-ink"> · {activeEntry.label}</span>
                  )}
                </span>
                <ChevronDown
                  aria-hidden
                  className="size-4 shrink-0 text-ink-faint"
                />
              </Button>
            }
          />
        )}
      </div>
    </>
  );
}
