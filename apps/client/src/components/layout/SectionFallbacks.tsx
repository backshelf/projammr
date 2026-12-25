import { TableSkeleton } from "@/components/tables/TableSkeleton";
import {
  sectionTitle,
  type SectionProminence,
} from "@workspace/ui/components/layout/section-head";
import { SECTION_HEAD } from "@workspace/ui/lib/shell";
import { cn } from "@workspace/ui/lib/utils";

const BAR = "rounded-sm border border-rule/70 bg-paper-sunk";
const SURFACE = "rounded-md border border-rule/70 bg-paper-sunk";

/** Non-interactive section heading placeholder matching `SectionHead`'s rhythm. */
function SectionHeadFallback({
  prominence = "default",
  widthClass = "w-24",
  trailing,
}: {
  prominence?: SectionProminence;
  widthClass?: string;
  trailing?: React.ReactNode;
}) {
  return (
    <div className={SECTION_HEAD}>
      <span className={cn(sectionTitle(prominence), "inline-block")}>
        <span
          className={cn(
            "inline-block h-[0.85em] align-middle",
            widthClass,
            BAR
          )}
        />
      </span>
      {trailing}
    </div>
  );
}

/**
 * Holds space for `CommentSection` and `TrackCommentsSection` while comments
 * stream in, matching the section head, optional track comment tabs, and
 * composer height without exposing focusable elements.
 */
export function CommentSectionFallback({
  prominence = "default",
  withTabs = false,
}: {
  prominence?: SectionProminence;
  withTabs?: boolean;
}) {
  return (
    <section data-slot="comment-section-fallback" aria-hidden>
      <SectionHeadFallback prominence={prominence} widthClass="w-24" />
      {withTabs && (
        <div className="mb-3.5 flex items-center gap-4 border-b border-rule/70 pb-2">
          <span className={cn("h-3.5 w-10", BAR)} />
          <span className={cn("h-3.5 w-24", BAR)} />
          <span className={cn("h-3.5 w-16", BAR)} />
        </div>
      )}
      <div className={cn("mt-4 h-24 w-full", SURFACE)} />
    </section>
  );
}

/**
 * Holds the single-line height of a folded `ActivityFeed` (`CollapsibleSection`
 * with `defaultOpen={false}`) so the page's trailing rhythm stays steady while
 * activity rows stream in.
 */
export function ActivityFeedFallback() {
  return (
    <div
      data-slot="activity-feed-fallback"
      aria-hidden
      className={cn(SECTION_HEAD, "mb-0")}
    >
      <span
        className={cn(
          sectionTitle(),
          "flex min-h-11 items-center gap-1.5 md:min-h-0"
        )}
      >
        <span className={cn("size-3 shrink-0", BAR)} />
        <span className={cn("inline-block h-[0.85em] w-20", BAR)} />
      </span>
    </div>
  );
}

/** Holds space for the open `ActivityFeed` of a project's home. */
export function OpenActivityFallback() {
  return (
    <section data-slot="open-activity-fallback" aria-hidden>
      <SectionHeadFallback widthClass="w-20" />
      <div className={cn("h-72 w-full", SURFACE)} />
    </section>
  );
}

/**
 * Holds space for `PluginInventory` and `SamplesInventory` (section head,
 * lede line, and compact patchbay surface) while inventory data streams in.
 */
export function InventorySectionFallback() {
  return (
    <section data-slot="inventory-section-fallback" aria-hidden>
      <SectionHeadFallback
        widthClass="w-20"
        trailing={<span className={cn("h-3 w-16", BAR)} />}
      />
      <p className="pb-3 text-micro">
        <span
          className={cn("inline-block h-[0.85em] w-44 align-middle", BAR)}
        />
      </p>
      <div className={cn("h-56 w-full", SURFACE)} />
    </section>
  );
}

/**
 * Holds space for `WorkHeatmap` (header with filter triggers, 53-week grid,
 * and streak caption) while heatmap data streams in.
 */
export function WorkHeatmapFallback() {
  return (
    <section data-slot="work-heatmap-fallback" aria-hidden>
      <div className="mb-3.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5">
        <span className={cn(sectionTitle(), "inline-block")}>
          <span
            className={cn("inline-block h-[0.85em] w-14 align-middle", BAR)}
          />
        </span>
        <div className="flex flex-wrap items-center gap-2 phone:w-full">
          <span className={cn("h-8 w-36 phone:flex-1", SURFACE)} />
          <span className={cn("h-8 w-32 phone:flex-1", SURFACE)} />
          <span className={cn("h-8 w-32 phone:flex-1", SURFACE)} />
        </div>
      </div>
      <div className="flex flex-col gap-3">
        <div className={cn("h-32 w-full", SURFACE)} />
        <p className="text-micro">
          <span
            className={cn("inline-block h-[0.85em] w-52 align-middle", BAR)}
          />
        </p>
      </div>
    </section>
  );
}

/**
 * Holds space for a linked `TrackLyrics` section (`CollapsibleSection` with
 * primary head and `NoteEditor`'s `min-h-40` surface) so relations and
 * attachments below do not shift while the linked note streams in.
 */
export function TrackLyricsFallback() {
  return (
    <section data-slot="track-lyrics-fallback" aria-hidden>
      <SectionHeadFallback prominence="primary" widthClass="w-20" />
      <div className={cn("min-h-40 w-full", SURFACE)} />
    </section>
  );
}

/**
 * Holds the initial project body column space while `todayPromise` settles so
 * conditional upper sections (`new`, `unassigned-sets`, `quiet`) arrive
 * atomically with `overview` and `collections` without shifting painted tables.
 */
export function ProjectBodyFallback() {
  return (
    <div data-slot="project-body-fallback" aria-hidden>
      <section>
        <SectionHeadFallback widthClass="w-28" />
        <TableSkeleton />
      </section>
    </div>
  );
}

const WEEK_STRIP_DAYS = [0, 1, 2, 3, 4, 5, 6] as const;

/**
 * Holds the vertical rhythm of `TodayReadout` (`WeekStrip` + `TodaySentence`)
 * inside the project masthead while `ProjectMastheadReadout` resolves, keeping
 * `ProjectHomeBody` from shifting downward after initial paint.
 */
export function TodayReadoutFallback() {
  return (
    <div
      data-slot="today-readout-fallback"
      aria-hidden
      className="flex flex-col gap-3"
    >
      <div className="flex flex-col gap-2">
        <div className="max-w-full overflow-x-auto [--hm-cell:11px] [--hm-gap:3px]">
          <div className="inline-flex flex-col gap-1">
            <div className="grid grid-flow-col grid-rows-1 gap-(--hm-gap)">
              {WEEK_STRIP_DAYS.map((day) => (
                <span
                  key={day}
                  className={cn("size-(--hm-cell) rounded-[2px]", BAR)}
                />
              ))}
            </div>
          </div>
        </div>
        <p className="text-micro">
          <span
            className={cn("inline-block h-[0.85em] w-36 align-middle", BAR)}
          />
        </p>
      </div>
      <p className="text-body">
        <span
          className={cn(
            "inline-block h-[0.85em] w-72 max-w-full align-middle",
            BAR
          )}
        />
      </p>
    </div>
  );
}
