import { useEffect, useId, useMemo, useState, type JSX } from "react";
import { IconChevronRight } from "@tabler/icons-react";
import {
  indexDeepDiffByTrack,
  summarizeTrackDeepDiff,
  type DeepDiff,
  type DeepTrackDiff,
  type StructureDiff,
  type TrackRow,
} from "@workspace/session-diff";
import { Button } from "@workspace/ui/components/button";
import { Rows } from "@workspace/ui/components/layout/rows";
import { sectionTitle } from "@workspace/ui/components/layout/section-head";
import { TrackSwatch } from "@workspace/ui/components/session-structure/track-swatch";
import { keyedByContent } from "@workspace/ui/lib/keyed";
import { LABEL } from "@workspace/ui/lib/shell";
import { cn } from "@workspace/ui/lib/utils";

import { call } from "../bridge";
import { ErrorLine } from "../error-line";
import { describeFailure } from "../use-command";
import { DeepSectionDetails, DeepTrackDetails } from "./deep-diff-details";
import { litRows } from "./skyline-model";

const MINUS = "\u2212";
const VISIBLE_TRACK_CAP = 5;
const EMPTY_KEYS: ReadonlySet<string> = new Set();

const ROW_GUTTER: Record<
  Exclude<TrackRow["status"], "same">,
  { mark: string; tone: string; nameTone: string; word: string }
> = {
  added: { mark: "+", tone: "text-art", nameTone: "text-art", word: "Added" },
  removed: {
    mark: MINUS,
    tone: "text-ink-faint",
    nameTone: "text-ink-faint line-through",
    word: "Removed",
  },
  renamed: {
    mark: "~",
    tone: "text-ink-soft",
    nameTone: "text-ink",
    word: "Renamed",
  },
  changed: {
    mark: "~",
    tone: "text-ink-soft",
    nameTone: "text-ink",
    word: "Changed",
  },
};

type FetchResult =
  | { status: "loaded"; key: string; diff: DeepDiff | null }
  | { status: "error"; key: string; message: string };

/** Concise fallback subtitle before `get_deep_diff` has been requested for this row. */
function rowPreview(row: TrackRow): string {
  switch (row.status) {
    case "added":
      return "added";
    case "removed":
      return "removed";
    case "renamed":
      return row.was ? `was ${row.was}` : "renamed";
    case "changed": {
      const devices = row.devices
        .filter((device) => device.status !== "same")
        .map(
          (device) => `${device.status === "added" ? "+" : MINUS}${device.name}`
        );
      return devices.length > 0 ? devices.join(", ") : "edited";
    }
    default:
      return "";
  }
}

/**
 * Expandable per-track deep diff disclosures for the Set screen.
 *
 * Keeps the 400px panel scannable by rendering compact hairline rows for each changed track and
 * lazily invoking `get_deep_diff` (local, offline Rust `Repo::deep_diff`) only when the producer
 * expands a row. Automatically invalidates and refetches whenever `cacheKey` (latest save or head
 * commit) changes while any row is open, and collapses cleanly when `setKey` (open set/branch)
 * changes.
 */
export function DeepDiffTracks({
  structure,
  setKey,
  cacheKey,
  hasSectionOrSampleChanges = false,
}: {
  /** Diff structure from head commit to latest save / live tracks. */
  structure: StructureDiff | null;
  /** Open set and branch identity; switching sets or branches collapses open rows. */
  setKey: string;
  /** Compared save/head identity; changing it invalidates cached deep diff and refetches if expanded. */
  cacheKey: string;
  /** True when clauses report section or replaced-sample changes even without changed tracks. */
  hasSectionOrSampleChanges?: boolean;
}): JSX.Element | null {
  const headingId = useId();
  const basePanelId = useId();

  const [expanded, setExpanded] = useState<{
    setKey: string;
    keys: ReadonlySet<string>;
  }>(() => ({ setKey, keys: EMPTY_KEYS }));
  const [showAll, setShowAll] = useState<{ setKey: string; open: boolean }>(
    () => ({ setKey, open: false })
  );
  const [result, setResult] = useState<FetchResult | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);

  const openKeys = expanded.setKey === setKey ? expanded.keys : EMPTY_KEYS;
  const showingAll = showAll.setKey === setKey ? showAll.open : false;

  const changedRows = useMemo(
    () => (structure ? litRows(structure) : []),
    [structure]
  );

  const requestKey = `${cacheKey}#${retryNonce}`;
  const isSettled = result !== null && result.key === requestKey;
  const wantsFetch = openKeys.size > 0;
  const loading = wantsFetch && !isSettled;
  const shouldFetch = wantsFetch && !isSettled;

  useEffect(() => {
    if (!shouldFetch) return;
    let cancelled = false;
    call("get_deep_diff").then(
      (diff) => {
        if (!cancelled) {
          setResult({ status: "loaded", key: requestKey, diff });
        }
      },
      (reason: unknown) => {
        if (!cancelled) {
          setResult({
            status: "error",
            key: requestKey,
            message: describeFailure(reason),
          });
        }
      }
    );
    return () => {
      cancelled = true;
    };
  }, [shouldFetch, requestKey]);

  const deepDiff = isSettled && result.status === "loaded" ? result.diff : null;
  const errorMessage =
    isSettled && result.status === "error" ? result.message : null;

  const trackIndex = useMemo(
    () => (deepDiff ? indexDeepDiffByTrack(deepDiff) : null),
    [deepDiff]
  );

  const hasTrackRows = changedRows.length > 0;
  if (!hasTrackRows && !hasSectionOrSampleChanges) {
    return null;
  }

  const capped = changedRows.length > VISIBLE_TRACK_CAP;
  const visibleRows =
    capped && !showingAll
      ? changedRows.slice(0, VISIBLE_TRACK_CAP)
      : changedRows;
  const hasColors = changedRows.some((row) => row.color !== undefined);

  function toggleKey(key: string): void {
    setExpanded((current) => {
      const base = current.setKey === setKey ? current.keys : EMPTY_KEYS;
      const next = new Set(base);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return { setKey, keys: next };
    });
  }

  function retry(): void {
    setRetryNonce((count) => count + 1);
  }

  function renderPanelBody(trackDiff: DeepTrackDiff | undefined): JSX.Element {
    if (loading) {
      return (
        <p role="status" className="text-micro text-ink-soft">
          Reading deep changes{"\u2026"}
        </p>
      );
    }
    if (errorMessage !== null) {
      return (
        <div className="flex flex-col gap-1.5">
          <ErrorLine error={errorMessage} />
          <Button
            type="button"
            variant="link"
            size="sm"
            className="h-auto self-start px-0 text-micro text-ink"
            onClick={retry}
          >
            Try again
          </Button>
        </div>
      );
    }
    if (!trackDiff) {
      return (
        <p className="text-micro text-ink-soft">
          No deeper track details in the latest save.
        </p>
      );
    }
    return <DeepTrackDetails track={trackDiff} />;
  }

  return (
    <section aria-labelledby={headingId} className="flex flex-col">
      <h2 id={headingId} className={cn(sectionTitle(), "mb-1.5")}>
        {hasTrackRows ? "Changed tracks" : "Set changes"}
      </h2>
      <Rows as="ul">
        {visibleRows.map((row, index) => {
          const isOpen = openKeys.has(row.key);
          const panelId = `${basePanelId}-track-${index}`;
          const gutter = row.status === "same" ? null : ROW_GUTTER[row.status];
          const deepTrack = trackIndex?.get({
            id: row.id,
            name: row.name,
            kind: row.kind,
            was: row.was,
            status: row.status,
          });
          const summary = deepTrack
            ? summarizeTrackDeepDiff(deepTrack).label
            : "";
          const subtitle = summary || rowPreview(row);

          return (
            <li key={row.key} className="border-t border-rule">
              <button
                type="button"
                aria-expanded={isOpen}
                aria-controls={panelId}
                onClick={() => toggleKey(row.key)}
                className={cn(
                  "flex min-h-8 w-full items-center gap-2 py-1.5 text-left motion-ink",
                  "hover:bg-[color-mix(in_oklab,var(--ink)_4%,transparent)]",
                  "focus-visible:rounded-sm focus-visible:ring-2 focus-visible:ring-ring/30 focus-visible:outline-none"
                )}
              >
                <IconChevronRight
                  size={12}
                  aria-hidden
                  className={cn(
                    "shrink-0 text-ink-faint motion-move",
                    isOpen && "rotate-90 text-ink-soft"
                  )}
                />
                {gutter && (
                  <span
                    className={cn(
                      "w-2 shrink-0 text-center font-sub text-small leading-none",
                      gutter.tone
                    )}
                  >
                    <span aria-hidden>{gutter.mark}</span>
                    <span className="sr-only">{gutter.word}</span>
                  </span>
                )}
                {hasColors && <TrackSwatch color={row.color} />}
                <span
                  className={cn(
                    "min-w-0 truncate text-small",
                    gutter?.nameTone ?? "text-ink"
                  )}
                >
                  {row.name}
                </span>
                {subtitle !== "" && (
                  <span className="ml-auto max-w-[52%] shrink-0 truncate text-micro text-ink-soft">
                    {subtitle}
                  </span>
                )}
              </button>
              {isOpen && (
                <div
                  id={panelId}
                  className="border-t border-rule/60 bg-paper-sunk/60 py-2 pr-2 pl-5"
                >
                  {renderPanelBody(deepTrack)}
                </div>
              )}
            </li>
          );
        })}

        {!hasTrackRows && hasSectionOrSampleChanges && (
          <li className="border-t border-rule">
            <button
              type="button"
              aria-expanded={openKeys.has("__set__")}
              aria-controls={`${basePanelId}-set`}
              onClick={() => toggleKey("__set__")}
              className={cn(
                "flex min-h-8 w-full items-center gap-2 py-1.5 text-left motion-ink",
                "hover:bg-[color-mix(in_oklab,var(--ink)_4%,transparent)]",
                "focus-visible:rounded-sm focus-visible:ring-2 focus-visible:ring-ring/30 focus-visible:outline-none"
              )}
            >
              <IconChevronRight
                size={12}
                aria-hidden
                className={cn(
                  "shrink-0 text-ink-faint motion-move",
                  openKeys.has("__set__") && "rotate-90 text-ink-soft"
                )}
              />
              <span className="min-w-0 truncate text-small text-ink">
                Inspect deep changes
              </span>
            </button>
            {openKeys.has("__set__") && (
              <div
                id={`${basePanelId}-set`}
                className="border-t border-rule/60 bg-paper-sunk/60 py-2 pr-2 pl-5"
              >
                {loading ? (
                  <p role="status" className="text-micro text-ink-soft">
                    Reading deep changes{"\u2026"}
                  </p>
                ) : errorMessage !== null ? (
                  <div className="flex flex-col gap-1.5">
                    <ErrorLine error={errorMessage} />
                    <Button
                      type="button"
                      variant="link"
                      size="sm"
                      className="h-auto self-start px-0 text-micro text-ink"
                      onClick={retry}
                    >
                      Try again
                    </Button>
                  </div>
                ) : deepDiff &&
                  (deepDiff.sections.length > 0 ||
                    deepDiff.samplesReplaced.length > 0) ? (
                  <div className="flex flex-col gap-2.5">
                    {keyedByContent(
                      deepDiff.sections,
                      (section) => section.tag
                    ).map(({ key, item: section }) => (
                      <div key={key} className="flex flex-col gap-1">
                        <p className={cn(LABEL, "text-ink-soft")}>
                          {section.tag}
                        </p>
                        <DeepSectionDetails section={section} />
                      </div>
                    ))}
                    {deepDiff.samplesReplaced.length > 0 && (
                      <div className="flex flex-col gap-0.5">
                        <p className={cn(LABEL, "text-ink-faint")}>
                          Replaced samples
                        </p>
                        <p className="text-micro [overflow-wrap:anywhere] text-ink-soft">
                          {deepDiff.samplesReplaced.join(", ")}
                        </p>
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="text-micro text-ink-soft">
                    No deeper changes in the latest save.
                  </p>
                )}
              </div>
            )}
          </li>
        )}

        {hasTrackRows &&
          deepDiff &&
          keyedByContent(deepDiff.sections, (section) => section.tag).map(
            ({ key, item: section }, index) => {
              const sectionKey = `__section__:${key}`;
              const isOpen = openKeys.has(sectionKey);
              const panelId = `${basePanelId}-section-${index}`;
              return (
                <li key={sectionKey} className="border-t border-rule">
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    aria-controls={panelId}
                    onClick={() => toggleKey(sectionKey)}
                    className={cn(
                      "flex min-h-8 w-full items-center gap-2 py-1.5 text-left motion-ink",
                      "hover:bg-[color-mix(in_oklab,var(--ink)_4%,transparent)]",
                      "focus-visible:rounded-sm focus-visible:ring-2 focus-visible:ring-ring/30 focus-visible:outline-none"
                    )}
                  >
                    <IconChevronRight
                      size={12}
                      aria-hidden
                      className={cn(
                        "shrink-0 text-ink-faint motion-move",
                        isOpen && "rotate-90 text-ink-soft"
                      )}
                    />
                    <span className="w-2 shrink-0 text-center font-sub text-small leading-none text-ink-soft">
                      <span aria-hidden>~</span>
                      <span className="sr-only">Changed</span>
                    </span>
                    <span className="min-w-0 truncate text-small text-ink">
                      {section.tag}
                    </span>
                    <span className="ml-auto shrink-0 text-micro text-ink-soft">
                      section
                    </span>
                  </button>
                  {isOpen && (
                    <div
                      id={panelId}
                      className="border-t border-rule/60 bg-paper-sunk/60 py-2 pr-2 pl-5"
                    >
                      <DeepSectionDetails section={section} />
                    </div>
                  )}
                </li>
              );
            }
          )}
      </Rows>

      {hasTrackRows && deepDiff && deepDiff.samplesReplaced.length > 0 && (
        <p className="border-t border-rule pt-1.5 text-micro [overflow-wrap:anywhere] text-ink-soft">
          <span className={cn(LABEL, "mr-1.5 text-ink-faint")}>
            Replaced samples
          </span>
          {deepDiff.samplesReplaced.join(", ")}
        </p>
      )}

      {deepDiff?.truncated && (
        <p className="pt-1 text-micro text-ink-faint">
          Showing the first changes; larger diff truncated.
        </p>
      )}

      {capped && (
        <Button
          type="button"
          variant="link"
          aria-expanded={showingAll}
          className="mt-1 self-start px-0 text-ink-soft"
          onClick={() => setShowAll({ setKey, open: !showingAll })}
        >
          {showingAll
            ? "Show fewer tracks"
            : `Show all ${changedRows.length} changed tracks`}
        </Button>
      )}
    </section>
  );
}
