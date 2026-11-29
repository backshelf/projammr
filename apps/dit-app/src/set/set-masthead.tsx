import type { JSX } from "react";
import { ArrowUpRight } from "@backshelf/icons";
import { Button } from "@workspace/ui/components/button";
import { EdgeBarcode } from "@workspace/ui/components/edge-barcode";
import { useFormat } from "@workspace/ui/components/format-provider";
import { MastheadDither } from "@workspace/ui/components/masthead-dither";
import { LABEL } from "@workspace/ui/lib/shell";
import { cn } from "@workspace/ui/lib/utils";

import { call } from "../bridge";
import { ErrorLine } from "../error-line";
import type { BranchRow, OpenSet } from "../ipc";
import { PanelMenu } from "../panel-menu";
import { useCommand } from "../use-command";
import { BranchPicker } from "./branch-picker";
import { MergeActions } from "./merge-actions";

const NO_BRANCHES: readonly BranchRow[] = [];

/**
 * The set's masthead, the panel's one bold element: the set's name in the display face, over its track's blurred
 * cover when it has one, with the branch picker, the time spent in the set since the last commit and the way to its
 * page on the web. The cover is the `--art-image` its parent sets with the accent (`artVarsFromAccent`); a set with no
 * artwork draws no band and reads in the grayscale accent, as every page without a cover does.
 */
export function SetMasthead({
  open,
  branches = NO_BRANCHES,
  live = false,
  hasUncommitted = false,
  hasArtwork,
  artworkUrl = null,
  timeSinceCommit,
  flushTop = true,
}: {
  open: OpenSet;
  /** Active branches of the open set (`main` first, then alphabetically). */
  branches?: readonly BranchRow[];
  /** Whether Live is currently running. */
  live?: boolean;
  /** Whether the open set has uncommitted saves waiting on the current branch. */
  hasUncommitted?: boolean;
  hasArtwork: boolean;
  /** Local cover artwork URL for cover-sampled glyph dithering. */
  artworkUrl?: string | null;
  /** Seconds in the set since its last commit; null when none is counted. */
  timeSinceCommit: number | null;
  /** Pull into the panel's top padding when nothing (notices or reported errors) sits above the masthead. */
  flushTop?: boolean;
}): JSX.Element {
  const format = useFormat();
  const { run, error } = useCommand();
  const time =
    timeSinceCommit === null
      ? null
      : `${format.timeInSet(timeSinceCommit)} in this set since the last commit`;
  const hasByline = open.branch !== null || time !== null;
  const barcodeValue = `DIT-${
    (open.name || "SET")
      .replace(/[^A-Za-z0-9]/g, "")
      .slice(0, 8)
      .toUpperCase() || "SET"
  }`;

  return (
    <section
      aria-label="The open set"
      className={cn(
        "relative isolate -mx-4 px-4",
        flushTop ? "-mt-4 pt-9" : "pt-9"
      )}
    >
      <EdgeBarcode value={barcodeValue} kind="Set" compact showDigits={false} />
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-(--masthead-h) overflow-hidden [--masthead-h:12rem]"
      >
        {hasArtwork && (
          <>
            <div className="masthead__art">
              <div className="masthead__tone">
                <div className="masthead__field bg-[image:var(--art-image)]" />
              </div>
            </div>
            <div className="masthead__scrim" />
          </>
        )}
        <MastheadDither imageUrl={artworkUrl} compact />
      </div>
      <header className="flex flex-col gap-1.5">
        <div className="flex items-start gap-1">
          <div className="min-w-0 flex-1">
            {open.track !== null && (
              <p
                className={cn(
                  LABEL,
                  "mb-1 flex items-center gap-1.5 truncate",
                  hasArtwork ? "on-art-soft" : "text-ink-soft"
                )}
              >
                <span aria-hidden="true" className="text-art">
                  +
                </span>
                <span className="truncate">Song · {open.track.title}</span>
              </p>
            )}
            <h1
              className={cn(
                "font-heading text-subtitle/[1.08] text-balance [overflow-wrap:anywhere]",
                hasArtwork ? "on-art" : "text-ink"
              )}
            >
              {open.name}
            </h1>
          </div>
          <PanelMenu signedIn />
        </div>
        {hasByline && (
          <div
            className={cn(
              "flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-small text-pretty",
              hasArtwork ? "on-art-soft" : "text-ink-soft"
            )}
          >
            <BranchPicker
              open={open}
              branches={branches}
              live={live}
              hasArtwork={hasArtwork}
            />
            <MergeActions
              open={open}
              branches={branches}
              live={live}
              hasUncommitted={hasUncommitted}
              hasArtwork={hasArtwork}
            />
            {open.branch !== null && time !== null && (
              <span aria-hidden>{"\u00b7"}</span>
            )}
            {time !== null && <span>{time}</span>}
          </div>
        )}
        {open.webPath !== null && (
          <div>
            <Button
              variant="link"
              className={cn(
                "-ml-1 gap-0.5 px-1",
                hasArtwork ? "on-art" : "text-ink"
              )}
              onClick={() =>
                void run(() => call("open_web", { path: open.webPath }))
              }
            >
              {open.track !== null ? "Open song on the web" : "Open on the web"}
              <ArrowUpRight aria-hidden />
            </Button>
            <ErrorLine error={error} />
          </div>
        )}
      </header>
    </section>
  );
}
