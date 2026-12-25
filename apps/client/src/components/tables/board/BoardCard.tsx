"use client";

import { SHEET_ROW, SheetCancelRow } from "@/components/dock/BottomSheet";
import { ArchivedFlag } from "@/components/track/ArchivedFlag";
import { imageUrl } from "@/lib/utils";
import { useDraggable } from "@dnd-kit/core";
import {
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  CircleDashed,
  DotsVertical,
  GripVertical,
} from "@backshelf/icons";
import type { Status } from "@workspace/api/api";
import { Formatted } from "@workspace/ui/components/format-provider";
import { Button } from "@workspace/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@workspace/ui/components/dropdown-menu";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@workspace/ui/components/sheet";
import { m, SPRING } from "@workspace/ui/lib/motion";
import { cn } from "@workspace/ui/lib/utils";
import { memo, useCallback, useEffect, useRef, useState } from "react";

import { TABLE_THUMB_WIDTH } from "../columns";
import { PriorityBadge } from "../Priority";
import { RowActionSheet } from "../cards/RowActionSheet";
import { ActionItems, StatusOption } from "../RowActions";
import type { BoardCardData, BoardCardMenu } from "./board-types";

type MenuFor = (rowId: number) => BoardCardMenu | null;

/** The list's row menu on a card, built when the menu opens. */
function CardMenuItems({ id, menuFor }: { id: number; menuFor: MenuFor }) {
  const menu = menuFor(id);
  if (!menu) return null;
  return (
    <ActionItems
      config={menu.config}
      target={menu.target}
      primitives={{
        Item: DropdownMenuItem,
        Separator: DropdownMenuSeparator,
        Sub: DropdownMenuSub,
        SubTrigger: DropdownMenuSubTrigger,
        SubContent: DropdownMenuSubContent,
      }}
    />
  );
}

/** The same menu as the list's bottom sheet, for a phone. */
function CardMenuSheet({
  card,
  menuFor,
  open,
  onOpenChange,
}: {
  card: BoardCardData;
  menuFor: MenuFor;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const menu = menuFor(card.id);
  if (!menu) return null;
  return (
    <RowActionSheet
      open={open}
      onOpenChange={onOpenChange}
      title={card.title}
      subtitle={card.subtitle}
      {...menu}
    />
  );
}

/**
 * One draggable kanban card. Its drag data carries the column it started in,
 * so `onDragEnd` knows which column to remove it from without scanning every
 * column's rows.
 *
 * On fine pointers, drag listeners attach to the card surface so users can grab
 * anywhere on the card (relying on `PointerSensor`'s 5px distance threshold so
 * clicks still fire). On coarse pointers, drag listeners attach only to the
 * dedicated grip handle (`touchAction: "none"`) so touch scrolling works across
 * the card body.
 */
export const BoardCard = memo(function BoardCard({
  card,
  columnId,
  onOpen,
  moveTargets,
  onMoveTo,
  menuFor,
  canEdit = true,
  isMobile = false,
  coarsePointer = false,
  layoutEnabled = false,
  overlay = false,
  tabIndex,
  onCardFocus,
  registerCardRef,
  onMenuOpenChange,
}: {
  card: BoardCardData;
  columnId: number;
  onOpen: (id: number) => void;
  moveTargets?: Status[];
  onMoveTo?: (
    rowId: number,
    sourceStatusId: number,
    targetStatusId: number
  ) => void;
  menuFor?: MenuFor;
  canEdit?: boolean;
  isMobile?: boolean;
  coarsePointer?: boolean;
  layoutEnabled?: boolean;
  overlay?: boolean;
  tabIndex?: number;
  onCardFocus?: (cardId: number) => void;
  registerCardRef?: (cardId: number, node: HTMLDivElement | null) => void;
  onMenuOpenChange?: (cardId: number, open: boolean) => void;
}) {
  const [sheetOpen, setSheetOpen] = useState(false);
  // Stays mounted once opened, so it can animate out and run what was chosen.
  const [sheetUsed, setSheetUsed] = useState(false);
  const [pickingStatus, setPickingStatus] = useState(false);
  const menuOpenRef = useRef(false);

  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: card.id,
    data: { statusId: columnId },
    disabled: overlay || !canEdit,
  });

  const dragOnCard = canEdit && !overlay && !coarsePointer;
  const dragOnHandle = canEdit && !overlay && coarsePointer;

  const setCardRefs = useCallback(
    (node: HTMLDivElement | null) => {
      if (!overlay) setNodeRef(node);
      registerCardRef?.(card.id, node);
    },
    [overlay, setNodeRef, registerCardRef, card.id]
  );

  const handleCardFocus = useCallback(() => {
    onCardFocus?.(card.id);
  }, [onCardFocus, card.id]);

  const handleMenuOpenChange = useCallback(
    (open: boolean) => {
      menuOpenRef.current = open;
      onMenuOpenChange?.(card.id, open);
    },
    [onMenuOpenChange, card.id]
  );

  useEffect(() => {
    return () => {
      if (menuOpenRef.current) {
        menuOpenRef.current = false;
        onMenuOpenChange?.(card.id, false);
      }
    };
  }, [onMenuOpenChange, card.id]);

  const cover = imageUrl(card.image, TABLE_THUMB_WIDTH);
  const canMove = Boolean(
    canEdit && onMoveTo && moveTargets && moveTargets.length > 0
  );
  const enableLayout = !overlay && layoutEnabled && !isDragging;

  const handleSheetOpenChange = (open: boolean) => {
    setSheetOpen(open);
    if (!open) setPickingStatus(false);
  };

  return (
    <m.div
      ref={overlay ? undefined : setCardRefs}
      layoutId={enableLayout ? `board-card-${card.id}` : undefined}
      layout={enableLayout}
      transition={enableLayout ? SPRING.surface : undefined}
      role={!overlay && !isMobile ? "article" : undefined}
      aria-label={!overlay && !isMobile ? card.title : undefined}
      tabIndex={!overlay && !isMobile ? tabIndex : undefined}
      data-board-card-id={!overlay ? card.id : undefined}
      onFocus={
        !overlay && !isMobile && onCardFocus ? handleCardFocus : undefined
      }
      {...(dragOnCard ? listeners : undefined)}
      className={cn(
        "flex w-full flex-col gap-2 rounded-md border border-rule bg-paper p-3 text-left",
        !overlay &&
          !isMobile &&
          "outline-none focus-visible:ring-2 focus-visible:ring-ring",
        dragOnCard && "cursor-grab active:cursor-grabbing",
        // The one place a lift is allowed: the floating overlay under the pointer.
        overlay && "shadow-overlay",
        isDragging && !overlay && "opacity-40"
      )}
    >
      <div className="flex items-start gap-1.5">
        {canEdit && !overlay && (
          <button
            type="button"
            aria-label={`Drag ${card.title}`}
            style={{ touchAction: "none" }}
            className="-ml-1 inline-flex size-7 shrink-0 cursor-grab items-center justify-center rounded-sm text-ink-soft hover:text-ink active:cursor-grabbing coarse:size-11"
            {...(dragOnHandle ? listeners : undefined)}
            {...attributes}
            tabIndex={isMobile ? 0 : -1}
          >
            <GripVertical className="size-4" aria-hidden />
          </button>
        )}
        <button
          type="button"
          tabIndex={isMobile ? undefined : -1}
          onClick={() => onOpen(card.id)}
          className="flex min-w-0 flex-1 items-start gap-2 text-left"
        >
          {cover && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={cover}
              alt=""
              width={32}
              height={32}
              loading="lazy"
              decoding="async"
              className="size-8 shrink-0 rounded object-cover"
            />
          )}
          <div className="min-w-0 flex-1">
            <p className="truncate text-body font-medium text-ink">
              {card.title}
            </p>
            {card.subtitle && (
              <p className="truncate text-micro text-ink-soft">
                {card.subtitle}
              </p>
            )}
            {card.savedAt && (
              <p className="truncate text-micro text-ink-faint">
                <Formatted>
                  {(format) => (
                    <time title={format.dateTime(card.savedAt!)}>
                      Saved {format.relative(card.savedAt!)}
                    </time>
                  )}
                </Formatted>
              </p>
            )}
          </div>
        </button>
        {!overlay &&
          (isMobile && menuFor ? (
            <>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="-mr-1 shrink-0 coarse:size-11"
                aria-label={`Actions for ${card.title}`}
                aria-haspopup="dialog"
                onClick={() => {
                  setSheetUsed(true);
                  setSheetOpen(true);
                }}
              >
                <DotsVertical className="size-4" aria-hidden />
              </Button>
              {sheetUsed && (
                <CardMenuSheet
                  card={card}
                  menuFor={menuFor}
                  open={sheetOpen}
                  onOpenChange={setSheetOpen}
                />
              )}
            </>
          ) : isMobile ? (
            <Sheet open={sheetOpen} onOpenChange={handleSheetOpenChange}>
              <SheetTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  className="-mr-1 shrink-0 coarse:size-11"
                  aria-label={`Actions for ${card.title}`}
                >
                  <DotsVertical className="size-4" aria-hidden />
                </Button>
              </SheetTrigger>
              <SheetContent
                side="bottom"
                showCloseButton={false}
                aria-describedby={undefined}
                className="max-h-[80dvh] gap-0 rounded-t-lg p-0"
              >
                <SheetHeader className="flex-row items-center gap-2 border-b border-rule px-4 py-3">
                  {pickingStatus && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      className="-ml-2 shrink-0 coarse:size-11"
                      aria-label="Back"
                      onClick={() => setPickingStatus(false)}
                    >
                      <ChevronLeft className="size-4" aria-hidden />
                    </Button>
                  )}
                  <SheetTitle className="truncate text-small">
                    {pickingStatus ? "Move to status" : card.title}
                  </SheetTitle>
                </SheetHeader>
                <div className="overflow-y-auto overscroll-contain py-1">
                  {pickingStatus && canMove && moveTargets && onMoveTo ? (
                    moveTargets.map((status) => (
                      <button
                        key={status.id}
                        type="button"
                        className={SHEET_ROW}
                        onClick={() => {
                          handleSheetOpenChange(false);
                          onMoveTo(card.id, columnId, status.id);
                        }}
                      >
                        <StatusOption status={status} />
                      </button>
                    ))
                  ) : (
                    <>
                      <button
                        type="button"
                        className={cn(
                          SHEET_ROW,
                          "[&_svg]:size-4.5 [&_svg]:shrink-0 [&_svg]:text-ink-soft"
                        )}
                        onClick={() => {
                          handleSheetOpenChange(false);
                          onOpen(card.id);
                        }}
                      >
                        <ArrowUpRight aria-hidden />
                        <span>Open</span>
                      </button>
                      {canMove && (
                        <button
                          type="button"
                          className={cn(
                            SHEET_ROW,
                            "[&_svg]:size-4.5 [&_svg]:shrink-0 [&_svg]:text-ink-soft"
                          )}
                          onClick={() => setPickingStatus(true)}
                        >
                          <CircleDashed aria-hidden />
                          <span>Move to status…</span>
                          <ChevronRight className="ml-auto" aria-hidden />
                        </button>
                      )}
                    </>
                  )}
                </div>
                <SheetCancelRow />
              </SheetContent>
            </Sheet>
          ) : (
            <DropdownMenu onOpenChange={handleMenuOpenChange}>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  tabIndex={-1}
                  onPointerDown={(e) => e.stopPropagation()}
                  className="-mr-1 shrink-0 coarse:size-11"
                  aria-label={`Actions for ${card.title}`}
                >
                  <DotsVertical className="size-4" aria-hidden />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="end"
                // Portalled, but still the card's child to React, whose drag
                // would otherwise start from a press on an item.
                onPointerDown={(e) => e.stopPropagation()}
              >
                {menuFor ? (
                  <CardMenuItems id={card.id} menuFor={menuFor} />
                ) : (
                  <>
                    <DropdownMenuItem onSelect={() => onOpen(card.id)}>
                      <ArrowUpRight />
                      Open
                    </DropdownMenuItem>
                    {canMove && moveTargets && onMoveTo && (
                      <>
                        <DropdownMenuSeparator />
                        <DropdownMenuLabel>Move to</DropdownMenuLabel>
                        {moveTargets.map((status) => (
                          <DropdownMenuItem
                            key={status.id}
                            onSelect={() =>
                              onMoveTo(card.id, columnId, status.id)
                            }
                          >
                            <StatusOption status={status} />
                          </DropdownMenuItem>
                        ))}
                      </>
                    )}
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          ))}
      </div>
      {card.archived && <ArchivedFlag className="self-start" />}
      {card.priority && (
        <PriorityBadge
          level={card.priority}
          hideDefault
          className="self-start"
        />
      )}
    </m.div>
  );
});
