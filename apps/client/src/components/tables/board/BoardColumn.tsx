"use client";

import { StatusDisplay } from "@/components/status/StatusDisplay";
import { AlertCircle } from "@backshelf/icons";
import type { Status } from "@workspace/api/api";
import { useDroppable } from "@dnd-kit/core";
import { Button } from "@workspace/ui/components/button";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { StatusChip } from "@workspace/ui/components/status-chip";
import { m } from "@workspace/ui/lib/motion";
import { cn } from "@workspace/ui/lib/utils";
import { memo, useCallback, useEffect, useRef } from "react";

import { AddCard } from "./AddCard";
import { LoadMoreRetry } from "../parts/LoadMoreRetry";
import { BoardCard } from "./BoardCard";
import type { BoardCardData, BoardCardMenu } from "./board-types";

const SKELETON_ROWS = [
  { id: "skeleton-1", title: "w-3/4", subtitle: "w-1/2" },
  { id: "skeleton-2", title: "w-2/3", subtitle: "w-2/5" },
  { id: "skeleton-3", title: "w-4/5", subtitle: "w-1/2" },
] as const;

function BoardCardSkeleton({
  titleWidth,
  subtitleWidth,
}: {
  titleWidth: string;
  subtitleWidth: string;
}) {
  return (
    <div
      data-slot="board-card-skeleton"
      aria-hidden="true"
      className="flex w-full items-center gap-2 rounded-md border border-rule bg-paper p-3"
    >
      <Skeleton className="size-4 shrink-0 rounded-sm" />
      <Skeleton className="size-8 shrink-0 rounded" />
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <Skeleton className={cn("h-3.5", titleWidth)} />
        <Skeleton className={cn("h-2.5", subtitleWidth)} />
      </div>
    </div>
  );
}

/**
 * The end of a column with more to come: it loads the next page as it scrolls
 * into view, as the list does, and stays a button for where that cannot be
 * watched.
 */
function LoadMore({
  loading,
  held,
  onLoadMore,
}: {
  loading: boolean;
  /** Cards already in the column; a new page that still leaves the end in
   *  view is watched for afresh. */
  held: number;
  onLoadMore: () => void;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const end = ref.current;
    if (!end || loading || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) onLoadMore();
    });
    observer.observe(end);
    return () => observer.disconnect();
  }, [loading, held, onLoadMore]);

  return (
    <Button
      ref={ref}
      variant="ghost"
      size="sm"
      onClick={onLoadMore}
      disabled={loading}
    >
      {loading ? "Loading…" : "Load more"}
    </Button>
  );
}

export const BoardColumn = memo(function BoardColumn({
  status,
  cards,
  rowCount,
  loading,
  error = null,
  hasMore,
  onLoadMore,
  onRetry,
  onOpen,
  entityLabel,
  moveTargets,
  onMoveTo,
  menuFor,
  onAdd,
  canEdit = true,
  isMobile = false,
  coarsePointer = false,
  layoutEnabled = false,
  panelId,
  tabId,
  className,
  activeCardId,
  onCardFocus,
  registerCardRef,
  onMenuOpenChange,
}: {
  status: Status;
  cards: BoardCardData[];
  rowCount: number;
  loading: boolean;
  error?: string | null;
  hasMore: boolean;
  onLoadMore: (statusId: number) => void;
  onRetry: (statusId: number) => void;
  onOpen: (id: number) => void;
  entityLabel?: string;
  moveTargets?: Status[];
  onMoveTo?: (
    rowId: number,
    sourceStatusId: number,
    targetStatusId: number
  ) => void;
  /** The card's full row menu; without it the menu only opens and moves. */
  menuFor?: (rowId: number) => BoardCardMenu | null;
  /** Creates a row in this column. */
  onAdd?: (statusId: number, title: string) => Promise<boolean>;
  canEdit?: boolean;
  isMobile?: boolean;
  coarsePointer?: boolean;
  layoutEnabled?: boolean;
  panelId?: string;
  tabId?: string;
  className?: string;
  activeCardId?: number | null;
  onCardFocus?: (cardId: number) => void;
  registerCardRef?: (cardId: number, node: HTMLDivElement | null) => void;
  onMenuOpenChange?: (cardId: number, open: boolean) => void;
}) {
  // The synthetic "No status" column (`id === 0`) cannot be a drop target
  // because PATCH statusId requires a positive status id.
  const { setNodeRef, isOver } = useDroppable({
    id: status.id,
    data: { statusId: status.id },
    disabled: status.id === 0 || !canEdit,
  });

  const handleLoadMore = useCallback(
    () => onLoadMore(status.id),
    [onLoadMore, status.id]
  );
  const handleRetry = useCallback(
    () => onRetry(status.id),
    [onRetry, status.id]
  );

  const isInitialLoading = loading && cards.length === 0;
  const isInitialError = error != null && cards.length === 0;
  const pluralEntity = entityLabel ? `${entityLabel}s` : "items";

  return (
    <div
      ref={setNodeRef}
      id={panelId}
      role={panelId ? "tabpanel" : undefined}
      aria-labelledby={tabId}
      className={cn(
        "flex w-full shrink-0 snap-start flex-col gap-3 rounded-lg border border-rule bg-paper-sunk/40 p-3 motion-ink md:w-[min(18rem,78vw)]",
        // Beside its neighbours a column is no taller than the window and
        // scrolls on its own, so its name never leaves the top of it. On a
        // phone, where one shows at a time, the tabs above name it.
        "md:max-h-[max(24rem,calc(100dvh-var(--dock,0px)-7rem))]",
        // A live drop target answers in the room's light rather than in ink.
        isOver && "ring-2 ring-art",
        className
      )}
    >
      <div className="flex items-center justify-between gap-2 px-1">
        {status.id === 0 ? (
          <StatusChip colour="var(--ink-soft)">{status.name}</StatusChip>
        ) : (
          <StatusDisplay status={status} variant="chip" />
        )}
        {isInitialLoading ? (
          <Skeleton
            data-slot="board-column-count-skeleton"
            aria-hidden="true"
            className="h-3.5 w-5 rounded"
          />
        ) : isInitialError ? (
          <span
            aria-hidden="true"
            className="text-micro text-ink-soft tabular-nums"
          >
            —
          </span>
        ) : (
          <span className="text-micro text-ink-soft tabular-nums">
            {rowCount}
          </span>
        )}
      </div>
      {onAdd && entityLabel && canEdit && status.id !== 0 && (
        <AddCard
          statusId={status.id}
          statusName={status.name}
          entityLabel={entityLabel}
          onAdd={onAdd}
        />
      )}
      {/* The inset keeps a card's focus ring clear of the scroller's clip. */}
      <m.div
        layoutScroll
        data-slot="board-column-cards"
        className="flex flex-col gap-2 md:-m-1 md:min-h-0 md:overflow-y-auto md:overscroll-y-auto md:p-1"
      >
        {isInitialLoading ? (
          <div aria-hidden="true" className="flex flex-col gap-2">
            {SKELETON_ROWS.map((row) => (
              <BoardCardSkeleton
                key={row.id}
                titleWidth={row.title}
                subtitleWidth={row.subtitle}
              />
            ))}
          </div>
        ) : isInitialError ? (
          <div
            role="alert"
            className="flex flex-col items-center gap-2 rounded-md border border-rule bg-paper-sunk p-4 text-center"
          >
            <AlertCircle className="size-4 text-danger" aria-hidden="true" />
            <div className="flex flex-col gap-0.5">
              <p className="text-small font-medium text-ink">
                {status.id === 0
                  ? `Couldn't load ${pluralEntity}`
                  : `Couldn't load ${status.name} ${pluralEntity}`}
              </p>
              <p className="text-micro text-ink-soft">{error}</p>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="mt-1 coarse:min-h-11"
              onClick={handleRetry}
            >
              Retry
            </Button>
          </div>
        ) : (
          <>
            {cards.map((card) => (
              <BoardCard
                key={card.id}
                card={card}
                columnId={status.id}
                onOpen={onOpen}
                moveTargets={moveTargets}
                onMoveTo={onMoveTo}
                menuFor={menuFor}
                canEdit={canEdit}
                isMobile={isMobile}
                coarsePointer={coarsePointer}
                layoutEnabled={layoutEnabled}
                tabIndex={activeCardId === card.id ? 0 : -1}
                onCardFocus={onCardFocus}
                registerCardRef={registerCardRef}
                onMenuOpenChange={onMenuOpenChange}
              />
            ))}
            {cards.length === 0 && (
              <p className="py-6 text-center text-micro text-ink-soft">
                {status.id === 0
                  ? "No items without a status"
                  : `No ${status.name.toLowerCase()} items`}
              </p>
            )}
          </>
        )}
        {cards.length > 0 && error != null ? (
          <div role="alert" className="flex justify-center text-micro">
            <LoadMoreRetry onRetry={handleRetry} />
          </div>
        ) : (
          hasMore && (
            <LoadMore
              loading={loading}
              held={cards.length}
              onLoadMore={handleLoadMore}
            />
          )
        )}
      </m.div>
    </div>
  );
});
