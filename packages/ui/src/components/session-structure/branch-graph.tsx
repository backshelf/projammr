"use client";

import { Button } from "@workspace/ui/components/button";
import { useCoarsePointer } from "@workspace/ui/hooks/use-coarse-pointer";
import { useIsMobile } from "@workspace/ui/hooks/use-mobile";
import {
  type BranchGraphCommit,
  type BranchGraphCompare,
  type BranchGraphEdge,
  type BranchGraphNode,
  buildBranchGraph,
  compareGraphNodes,
} from "@workspace/ui/components/session-structure/branch-graph-layout";
import type { SessionBranch } from "@workspace/ui/lib/commit-log";
import {
  defaultFormatters,
  type Formatters,
} from "@workspace/ui/lib/formatters";
import { LABEL } from "@workspace/ui/lib/shell";
import { cn } from "@workspace/ui/lib/utils";
import {
  type KeyboardEvent,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

const LANE_WIDTH = 18;
const LANE_PAD_X = 12;
const ROW_HEIGHT = 40;
const COARSE_ROW_HEIGHT = 44;
const PHONE_ROW_HEIGHT = 64;
const INITIAL_VISIBLE = 24;

function laneX(lane: number): number {
  return LANE_PAD_X + lane * LANE_WIDTH;
}

function rowY(row: number, rowHeight: number): number {
  return row * rowHeight + rowHeight / 2;
}

function edgePath(edge: BranchGraphEdge, rowHeight: number): string {
  const x1 = laneX(edge.fromLane);
  const y1 = rowY(edge.fromRow, rowHeight);
  const x2 = laneX(edge.toLane);
  const y2 = rowY(edge.toRow, rowHeight);
  if (edge.isMerge) {
    if (x1 === x2) {
      const bowX = x1 + LANE_WIDTH * 0.45;
      return `M ${x1} ${y1} C ${bowX} ${y1}, ${bowX} ${y2}, ${x2} ${y2}`;
    }
    // Smooth Bezier from merge commit into the merged branch's lane, then straight to the merge parent.
    const dy = y2 - y1;
    const step = Math.min(Math.abs(dy), rowHeight * 0.75) * Math.sign(dy || 1);
    const bendY = y1 + step;
    const cx1 = x1 + (x2 - x1) * 0.65;
    const cy2 = y1 + step * 0.35;
    return `M ${x1} ${y1} C ${cx1} ${y1}, ${x2} ${cy2}, ${x2} ${bendY} L ${x2} ${y2}`;
  }
  if (x1 === x2) {
    return `M ${x1} ${y1} L ${x2} ${y2}`;
  }
  // Smooth S-curve from child commit down into parent commit's lane at the fork point.
  const midY = y2 - rowHeight * 0.55;
  return `M ${x1} ${y1} L ${x1} ${Math.max(y1, midY)} C ${x1} ${y2}, ${x2} ${midY}, ${x2} ${y2}`;
}

export type { BranchGraphCompare };

export type BranchGraphProps = {
  /** All-branch commit history (`GET /sessions/:id/commits` with `branch` omitted). */
  commits: readonly BranchGraphCommit[];
  /** Active branches for stable lane ordering and current-branch badges. */
  branches?: readonly SessionBranch[];
  /** Currently viewed branch name, highlighted in `--art`. */
  activeBranch?: string | null;
  /** Currently active comparison endpoints, highlighted with `From` / `To`. */
  marked?: { from?: number | null; to?: number | null };
  format?: Formatters;
  /** Fixed "now" for deterministic relative timestamps (SSR and tests). */
  asOf?: Date;
  /** Invoked when Escape clears the active comparison. */
  onClear?: () => void;
  /** Invoked when a branch label chip is clicked to switch branches. */
  onSelectBranch?: (branchName: string) => void;
  className?: string;
} & (
  | {
      /** Invoked when two commits (same or different branches) are chosen to compare. */
      onCompare: (compare: BranchGraphCompare) => void;
      still?: false;
    }
  | {
      /** Draws the graph with nothing to press, for a page that ships no script. */
      still: true;
      onCompare?: undefined;
    }
);

/**
 * Per-set branch commit graph consuming all-branch commit history.
 *
 * Draws one vertical lane per branch with curved fork-point connectors, commit
 * nodes, and branch head labels. Supports roving-tabindex keyboard navigation
 * (`ArrowUp`/`ArrowDown`/`ArrowLeft`/`ArrowRight`/`Home`/`End`), `Enter`/`Space`
 * or click to anchor a commit and compare against any other commit across
 * branches, and `Escape` to clear.
 */
const noSubscribe = () => () => {};
const currentMinute = () => Math.floor(Date.now() / 60_000);

export function BranchGraph({
  commits,
  branches = [],
  activeBranch,
  marked,
  format,
  asOf,
  onCompare,
  onClear,
  onSelectBranch,
  still = false,
  className,
}: BranchGraphProps) {
  const formats = format ?? defaultFormatters();
  const clientMinute = useSyncExternalStore(
    noSubscribe,
    currentMinute,
    () => null
  );
  const effectiveAsOf = useMemo(
    () =>
      asOf ?? (clientMinute !== null ? new Date(clientMinute * 60_000) : null),
    [asOf, clientMinute]
  );
  const phone = useIsMobile();
  const coarse = useCoarsePointer();
  const rowHeight = phone
    ? PHONE_ROW_HEIGHT
    : coarse
      ? COARSE_ROW_HEIGHT
      : ROW_HEIGHT;
  const helpId = useId();
  const [expanded, setExpanded] = useState(false);
  const [anchorId, setAnchorId] = useState<number | null>(null);
  const [activeId, setActiveId] = useState<number | null>(null);
  const [announced, setAnnounced] = useState("");
  const buttonsRef = useRef(new Map<number, HTMLButtonElement>());

  const model = useMemo(
    () => buildBranchGraph({ commits, branches, activeBranch }),
    [commits, branches, activeBranch]
  );

  const visibleNodes = useMemo(
    () =>
      expanded || model.nodes.length <= INITIAL_VISIBLE
        ? model.nodes
        : model.nodes.slice(0, INITIAL_VISIBLE),
    [expanded, model.nodes]
  );

  const visibleEdges = useMemo(
    () =>
      model.edges.filter(
        (edge) =>
          edge.fromRow < visibleNodes.length && edge.toRow < visibleNodes.length
      ),
    [model.edges, visibleNodes.length]
  );

  if (model.nodes.length === 0) return null;

  const anchor =
    anchorId != null
      ? (visibleNodes.find((node) => node.id === anchorId) ?? null)
      : null;

  const focusedNode =
    visibleNodes.find((node) => node.id === activeId) ?? visibleNodes[0]!;

  const graphWidth = Math.max(
    LANE_PAD_X * 2 + Math.max(model.lanes.length - 1, 0) * LANE_WIDTH,
    28
  );
  const graphHeight = visibleNodes.length * rowHeight;
  // Typed as the button it is wherever the button props below are given.
  const Row = (still ? "div" : "button") as "button";

  const markedEndOf = (node: BranchGraphNode): "from" | "to" | null => {
    if (node.saveId == null) return null;
    if (marked?.from === node.saveId) return "from";
    if (marked?.to === node.saveId) return "to";
    return null;
  };

  const describeNode = (node: BranchGraphNode): string => {
    const label = node.kind === "checkpoint" ? "Checkpoint" : node.message;
    const end = markedEndOf(node);
    return [
      label,
      `branch ${node.branch}`,
      node.forkedFromBranch ? `forked from ${node.forkedFromBranch}` : null,
      node.mergeParentHash
        ? node.mergedFromBranch
          ? `merge commit from ${node.mergedFromBranch}`
          : "merge commit"
        : null,
      node.headBranches.length > 0
        ? `head of ${node.headBranches.join(", ")}`
        : null,
      formats.dateTime(node.committedAt),
      anchor?.id === node.id
        ? "selected to compare"
        : end === "from"
          ? "marked From"
          : end === "to"
            ? "marked To"
            : null,
    ]
      .filter(Boolean)
      .join(" · ");
  };

  const selectForCompare = (node: BranchGraphNode) => {
    setActiveId(node.id);
    if (node.saveId == null) return;

    if (anchor && anchor.id === node.id) {
      setAnchorId(null);
      setAnnounced("Selection cleared.");
      return;
    }

    if (anchor) {
      const result = compareGraphNodes(anchor, node);
      if (result) {
        setAnchorId(null);
        setAnnounced(
          `Comparing ${anchor.message} (${anchor.branch}) with ${node.message} (${node.branch}).`
        );
        onCompare?.(result);
        return;
      }
    }

    setAnchorId(node.id);
    setAnnounced(
      `Selected ${node.message} on ${node.branch}. Choose another commit to compare.`
    );
  };

  const focusRow = (index: number) => {
    const next = visibleNodes[index];
    if (!next) return;
    setActiveId(next.id);
    buttonsRef.current.get(next.id)?.focus();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      if (anchorId != null) {
        setAnchorId(null);
        setAnnounced("Selection cleared.");
        return;
      }
      setAnnounced("Compare cleared.");
      onClear?.();
      return;
    }

    const currentIndex = visibleNodes.findIndex(
      (node) => node.id === focusedNode.id
    );
    if (currentIndex === -1) return;

    if (event.key === "ArrowDown" || event.key === "ArrowRight") {
      event.preventDefault();
      focusRow(Math.min(visibleNodes.length - 1, currentIndex + 1));
      return;
    }
    if (event.key === "ArrowUp" || event.key === "ArrowLeft") {
      event.preventDefault();
      focusRow(Math.max(0, currentIndex - 1));
      return;
    }
    if (event.key === "Home") {
      event.preventDefault();
      focusRow(0);
      return;
    }
    if (event.key === "End") {
      event.preventDefault();
      focusRow(visibleNodes.length - 1);
      return;
    }
    if (event.key === "Enter" || event.key === " ") {
      const target = visibleNodes[currentIndex];
      if (!target) return;
      event.preventDefault();
      selectForCompare(target);
    }
  };

  return (
    <div
      className={cn("flex flex-col gap-2 border-y border-rule py-3", className)}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          className="flex flex-wrap items-center gap-1.5"
          role="group"
          aria-label="Branch lanes"
        >
          {model.lanes.map((lane) => {
            const chipClasses = cn(
              "inline-flex items-center gap-1.5 rounded-sm border px-2 py-0.5 text-micro motion-ink",
              lane.isActive
                ? "border-art/50 bg-art/10 text-ink"
                : "border-rule bg-paper-sunk text-ink-soft",
              onSelectBranch &&
                "hover:border-rule-strong hover:text-ink coarse:min-h-11 coarse:px-3"
            );
            const dot = (
              <span
                aria-hidden
                className={cn(
                  "size-1.5 shrink-0 rounded-full",
                  lane.isActive ? "bg-art" : "bg-ink-faint"
                )}
              />
            );
            if (onSelectBranch) {
              return (
                <button
                  key={lane.name}
                  type="button"
                  aria-pressed={lane.isActive}
                  onClick={() => onSelectBranch(lane.name)}
                  className={chipClasses}
                >
                  {dot}
                  <span>{lane.name}</span>
                </button>
              );
            }
            return (
              <span key={lane.name} className={chipClasses}>
                {dot}
                <span>{lane.name}</span>
              </span>
            );
          })}
        </div>

        {!still && (
          <div className="flex items-center gap-2 text-micro text-ink-soft">
            {anchor ? (
              <>
                <span className="text-ink">
                  From <span className="tabular-nums">{anchor.shortId}</span> (
                  {anchor.branch}) — pick another commit
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  onClick={() => {
                    setAnchorId(null);
                    setAnnounced("Selection cleared.");
                  }}
                >
                  Cancel
                </Button>
              </>
            ) : (
              <span id={helpId}>
                Select any two commits to compare across branches
              </span>
            )}
          </div>
        )}
      </div>

      <div
        role="group"
        aria-label="Branch commit graph"
        aria-describedby={anchor || still ? undefined : helpId}
        onKeyDown={still ? undefined : handleKeyDown}
        className="relative overflow-x-auto"
      >
        <div
          className="relative flex min-w-full"
          style={{ minHeight: `${graphHeight}px` }}
        >
          <svg
            aria-hidden="true"
            width={graphWidth}
            height={graphHeight}
            viewBox={`0 0 ${graphWidth} ${graphHeight}`}
            className="pointer-events-none shrink-0"
          >
            {visibleEdges.map((edge) => (
              <path
                key={`${edge.fromRow}-${edge.toRow}-${edge.branch}-${edge.isMerge ? "merge" : "parent"}`}
                d={edgePath(edge, rowHeight)}
                fill="none"
                strokeLinecap="round"
                strokeWidth={edge.isActive ? 1.75 : edge.isMerge ? 1.5 : 1.25}
                strokeDasharray={edge.isFork ? "3 2" : undefined}
                data-fork-edge={edge.isFork ? "true" : undefined}
                data-merge-edge={edge.isMerge ? "true" : undefined}
                className={cn(
                  edge.isActive
                    ? "stroke-art"
                    : edge.isMerge
                      ? "stroke-ink-soft"
                      : "stroke-rule-strong"
                )}
              />
            ))}
            {visibleNodes.map((node) => {
              const cx = laneX(node.lane);
              const cy = rowY(node.row, rowHeight);
              const isActiveBranch = activeBranch === node.branch;
              const isMerge = node.mergeParentHash != null;
              const isSelected =
                anchor?.id === node.id || markedEndOf(node) != null;
              const radius =
                node.kind === "checkpoint" ? 3 : isMerge ? 4.75 : 4.25;
              return (
                <g key={node.id} data-merge-node={isMerge ? "true" : undefined}>
                  {isSelected && (
                    <circle
                      cx={cx}
                      cy={cy}
                      r={radius + 3}
                      fill="none"
                      strokeWidth={1.75}
                      className="stroke-ink"
                    />
                  )}
                  {isMerge ? (
                    <>
                      <circle
                        cx={cx}
                        cy={cy}
                        r={radius}
                        strokeWidth={1.5}
                        className={cn(
                          isActiveBranch
                            ? "fill-paper stroke-art"
                            : "fill-paper stroke-ink-soft"
                        )}
                      />
                      <circle
                        cx={cx}
                        cy={cy}
                        r={2}
                        className={cn(
                          isActiveBranch ? "fill-art" : "fill-ink-soft"
                        )}
                      />
                    </>
                  ) : (
                    <circle
                      cx={cx}
                      cy={cy}
                      r={radius}
                      strokeWidth={node.kind === "checkpoint" ? 1.5 : 0}
                      className={cn(
                        node.kind === "checkpoint"
                          ? isActiveBranch
                            ? "fill-paper stroke-art"
                            : "fill-paper stroke-ink-faint"
                          : isActiveBranch
                            ? "fill-art"
                            : "fill-ink-soft"
                      )}
                    />
                  )}
                </g>
              );
            })}
          </svg>

          <ul className="min-w-[15rem] flex-1">
            {visibleNodes.map((node) => {
              const isAnchored = anchor?.id === node.id;
              const end = markedEndOf(node);
              const isTabStop = focusedNode.id === node.id;
              const label =
                node.kind === "checkpoint" ? "checkpoint" : node.message;
              const hasBranchMeta =
                node.headBranches.length > 0 ||
                Boolean(node.forkedFromBranch) ||
                Boolean(node.mergeParentHash);

              return (
                <li
                  key={node.id}
                  style={{ height: `${rowHeight}px` }}
                  className="flex items-center"
                >
                  <Row
                    {...(!still && {
                      ref: (el: HTMLButtonElement | null) => {
                        if (el) buttonsRef.current.set(node.id, el);
                        else buttonsRef.current.delete(node.id);
                      },
                      type: "button" as const,
                      tabIndex: isTabStop ? 0 : -1,
                      "aria-label": describeNode(node),
                      "aria-pressed": isAnchored || end != null,
                      onClick: () => selectForCompare(node),
                      onFocus: () => setActiveId(node.id),
                    })}
                    data-commit={node.id}
                    data-branch={node.branch}
                    data-lane={node.lane}
                    data-fork={node.forkedFromBranch ? "true" : undefined}
                    data-fork-point={node.isForkPoint ? "true" : undefined}
                    data-merge={node.mergeParentHash ? "true" : undefined}
                    data-marked={end ?? (isAnchored ? "anchor" : undefined)}
                    className={cn(
                      "flex h-full w-full min-w-0 items-center gap-2 overflow-hidden rounded-sm px-2 text-left motion-ink outline-none",
                      "phone:flex-col phone:items-stretch phone:justify-center phone:gap-1 phone:py-1.5",
                      !still &&
                        "hover:bg-[color-mix(in_oklab,var(--ink)_4%,transparent)] focus-visible:ring-2 focus-visible:ring-art focus-visible:ring-inset",
                      (isAnchored || end != null) &&
                        "bg-[color-mix(in_oklab,var(--ink)_5%,transparent)]"
                    )}
                  >
                    <span
                      className={cn(
                        "order-2 min-w-0 truncate phone:order-none phone:w-full",
                        node.kind === "checkpoint"
                          ? "text-micro text-ink-faint"
                          : "text-small text-ink"
                      )}
                    >
                      {label}
                    </span>

                    <span className="contents phone:flex phone:min-w-0 phone:flex-nowrap phone:items-center phone:gap-1.5">
                      {hasBranchMeta && (
                        <span className="contents phone:flex phone:min-w-0 phone:shrink phone:items-center phone:gap-1.5 phone:overflow-hidden">
                          {node.headBranches.map((branchName) => (
                            <span
                              key={branchName}
                              data-branch-label={branchName}
                              className={cn(
                                "order-1 shrink-0 rounded-sm border px-1.5 py-px text-micro phone:order-none phone:min-w-0 phone:shrink phone:truncate",
                                activeBranch === branchName
                                  ? "border-art/50 bg-art/10 text-ink"
                                  : "border-rule bg-paper-sunk text-ink-soft"
                              )}
                            >
                              {branchName}
                            </span>
                          ))}
                          {node.forkedFromBranch && (
                            <span className="order-3 shrink-0 text-micro text-ink-faint phone:order-none phone:min-w-0 phone:shrink phone:truncate">
                              from {node.forkedFromBranch}
                            </span>
                          )}
                          {node.mergeParentHash && (
                            <span className="order-3 shrink-0 text-micro text-ink-faint phone:order-none phone:min-w-0 phone:shrink phone:truncate">
                              {node.mergedFromBranch
                                ? `merged ${node.mergedFromBranch}`
                                : "merge"}
                            </span>
                          )}
                        </span>
                      )}

                      {isAnchored ? (
                        <span
                          className={cn(
                            LABEL,
                            "order-4 shrink-0 whitespace-nowrap text-art phone:order-none"
                          )}
                        >
                          Compare from
                        </span>
                      ) : end != null ? (
                        <span
                          className={cn(
                            LABEL,
                            "order-4 shrink-0 whitespace-nowrap text-art phone:order-none"
                          )}
                        >
                          {end === "from" ? "From" : "To"}
                        </span>
                      ) : null}

                      <span className="order-5 ml-auto flex shrink-0 items-baseline gap-2 pl-1 text-micro whitespace-nowrap text-ink-soft tabular-nums phone:order-none phone:pl-0">
                        <span className="text-ink-faint">{node.shortId}</span>
                        <time
                          dateTime={node.committedAt}
                          title={
                            still
                              ? undefined
                              : formats.dateTime(node.committedAt)
                          }
                        >
                          {effectiveAsOf
                            ? formats.relative(node.committedAt, effectiveAsOf)
                            : formats.date(node.committedAt)}
                        </time>
                      </span>
                    </span>
                  </Row>
                </li>
              );
            })}
          </ul>
        </div>
      </div>

      {!still && !expanded && model.nodes.length > INITIAL_VISIBLE && (
        <div className="flex justify-center pt-1">
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={() => setExpanded(true)}
          >
            Show {model.nodes.length - INITIAL_VISIBLE} older commits in graph
          </Button>
        </div>
      )}

      {!still && (
        <span role="status" aria-live="polite" className="sr-only">
          {announced}
        </span>
      )}
    </div>
  );
}
