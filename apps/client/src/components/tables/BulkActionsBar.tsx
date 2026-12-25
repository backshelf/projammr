"use client";

import {
  BottomSheet,
  SHEET_ROW,
  SheetCancelRow,
} from "@/components/dock/BottomSheet";
import type { FieldValue } from "@/fields/types";
import { Check, Play as PlayIcon, PlaylistAdd, X } from "@backshelf/icons";
import type { Label, PriorityLevel, Status } from "@workspace/api/api";
import { Button } from "@workspace/ui/components/button";
import {
  Collapsible,
  CollapsibleChevron,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@workspace/ui/components/collapsible";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@workspace/ui/components/dropdown-menu";
import { Label as FieldLabel } from "@workspace/ui/components/label";
import { useIsMobile } from "@workspace/ui/hooks/use-mobile";
import { FADE, LEAVE, m, SPRING } from "@workspace/ui/lib/motion";
import { cn } from "@workspace/ui/lib/utils";
import { useEffect, useRef, useState } from "react";

import { sheetPrimitives } from "./cards/RowActionSheet";
import { PriorityBadge } from "./Priority";
import { SetFieldPopover } from "./SetFieldPopover";
import type { ActionPrimitives, DeclaredActionItem } from "./RowActions";
import { StatusOption } from "./RowActions";
import {
  type BulkField,
  BulkSetFieldDraftInput,
  BulkSetFieldNote,
  useBulkSetFieldForm,
} from "./use-bulk-set-field-form";

/**
 * Inline sheet sub-view for "Set field…" on phones. Replaces the desktop
 * `SetFieldPopover` so the mobile bulk sheet never stacks a floating popover
 * over a bottom sheet, keeping every touch control at least 44px tall.
 */
function MobileSetFieldSection({
  fields,
  disabled,
  onApply,
}: {
  fields: readonly BulkField[];
  disabled?: boolean;
  onApply: (key: string, value: FieldValue) => void | Promise<void>;
}) {
  const {
    id,
    field,
    config,
    kind,
    DraftInput,
    raw,
    error,
    selectField,
    setValue,
    apply,
  } = useBulkSetFieldForm({
    fields,
    onApply,
    onAfterApply: (reset) => reset(),
  });

  return (
    <Collapsible>
      <CollapsibleTrigger
        disabled={disabled}
        className={cn(SHEET_ROW, "justify-between")}
      >
        <span>Set field…</span>
        <CollapsibleChevron />
      </CollapsibleTrigger>
      <CollapsibleContent className="px-4 pt-1 pb-3">
        <form aria-label="Set a field" onSubmit={apply} className="grid gap-3">
          {fields.length > 1 && (
            <div className="grid gap-1.5">
              <span
                id={`${id}-field-label`}
                className="text-micro text-ink-soft"
              >
                Field
              </span>
              <div
                role="radiogroup"
                aria-labelledby={`${id}-field-label`}
                className="flex flex-wrap gap-1.5"
              >
                {fields.map((candidate) => {
                  const selected = candidate.key === field?.key;
                  return (
                    <button
                      key={candidate.key}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      disabled={disabled}
                      className={cn(
                        "inline-flex min-h-11 items-center gap-1.5 rounded-md border px-3 text-small motion-ink",
                        selected
                          ? "border-ink bg-ink text-paper"
                          : "border-rule bg-paper text-ink-soft hover:text-ink"
                      )}
                      onClick={() => selectField(candidate.key)}
                    >
                      {candidate.name}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {DraftInput && config && kind && field && (
            <div className="grid gap-1.5">
              <FieldLabel
                id={`${id}-value-label`}
                htmlFor={`${id}-value`}
                className="text-micro text-ink-soft"
              >
                {fields.length === 1 ? field.name : "Value"}
              </FieldLabel>
              {config.type === "select" && config.options ? (
                <div
                  role="radiogroup"
                  aria-labelledby={`${id}-value-label`}
                  className="divide-y divide-rule rounded-md border border-rule"
                >
                  <button
                    type="button"
                    role="radio"
                    aria-checked={raw === ""}
                    disabled={disabled}
                    className={cn(
                      "flex min-h-11 w-full items-center justify-between px-3 text-left text-small text-ink-soft",
                      raw === "" && "text-ink"
                    )}
                    onClick={() => setValue("")}
                  >
                    <span>Clear value</span>
                    {raw === "" && (
                      <Check className="size-4 shrink-0 text-art" />
                    )}
                  </button>
                  {config.options.map((option) => {
                    const selected = raw === option.label;
                    return (
                      <button
                        key={option.value}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        disabled={disabled}
                        className="flex min-h-11 w-full items-center justify-between px-3 text-left text-small text-ink"
                        onClick={() => setValue(option.label)}
                      >
                        <span className="truncate">{option.label}</span>
                        {selected && (
                          <Check className="size-4 shrink-0 text-art" />
                        )}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <BulkSetFieldDraftInput
                  id={id}
                  field={field}
                  config={config}
                  kind={kind}
                  raw={raw}
                  error={error}
                  onChange={setValue}
                />
              )}
              <BulkSetFieldNote id={id} kind={kind} error={error} />
            </div>
          )}

          <Button
            type="submit"
            size="sm"
            disabled={disabled}
            className="min-h-11 w-full"
          >
            Apply to selection
          </Button>
        </form>
      </CollapsibleContent>
    </Collapsible>
  );
}

const DROPDOWN_PRIMITIVES = {
  Item: DropdownMenuItem,
  Sub: DropdownMenuSub,
  SubTrigger: DropdownMenuSubTrigger,
  SubContent: DropdownMenuSubContent,
};

/** A label as a menu option: a colour dot beside its name, the same pairing
 *  the labels cell's own picker uses. */
function LabelOption({ label }: { label: Label }) {
  return (
    <>
      <span
        aria-hidden
        className="size-3 shrink-0 rounded-full"
        style={{ backgroundColor: label.colourHex }}
      />
      <span className="truncate">{label.name}</span>
    </>
  );
}

/**
 * The Labels menu's body: "Add label…" and "Remove label…", each a sub-menu
 * listing every project label, then "New label…". The same list either way — a bulk target
 * carries no per-row label state to tick against — so adding and removing
 * are two mirrored lists rather than one with a mixed state.
 *
 * Generic over `ActionPrimitives` so the desktop dropdown and the phone
 * disclosure host the identical list; only the primitives differ.
 */
function LabelSubmenus({
  labels,
  onPick,
  onNew,
  primitives,
}: {
  labels: Label[];
  onPick: (add: number[], remove: number[]) => void;
  onNew?: () => void;
  primitives: Pick<
    ActionPrimitives,
    "Item" | "Sub" | "SubTrigger" | "SubContent"
  >;
}) {
  const { Item, Sub, SubTrigger, SubContent } = primitives;
  const newLabel = onNew && <Item onSelect={onNew}>New label…</Item>;
  if (labels.length === 0) return newLabel;
  return (
    <>
      <Sub>
        <SubTrigger>Add label…</SubTrigger>
        <SubContent className="max-h-72 overflow-y-auto">
          {labels.map((label) => (
            <Item key={label.id} onSelect={() => onPick([label.id], [])}>
              <LabelOption label={label} />
            </Item>
          ))}
        </SubContent>
      </Sub>
      <Sub>
        <SubTrigger>Remove label…</SubTrigger>
        <SubContent className="max-h-72 overflow-y-auto">
          {labels.map((label) => (
            <Item key={label.id} onSelect={() => onPick([], [label.id])}>
              <LabelOption label={label} />
            </Item>
          ))}
        </SubContent>
      </Sub>
      {newLabel}
    </>
  );
}

/**
 * Floating bar shown while rows are selected. Renders only the actions whose
 * handler was supplied. "Set status", "Add to collection", "Labels" and
 * "Priority" open a small dropdown of options; "Delete" hands off to the
 * table's confirmation; "Move" opens the move dialog. The table kind's
 * declared `actions` sit just before "Move", one button each. When the current
 * page's rows are all selected and the filter matches more, the bar offers
 * escalating to "all N matching" — in that mode only "Add to collection"
 * drops out, because it takes explicit row ids rather than a selection the
 * server can resolve from the filter alone.
 *
 * The bar wraps within the viewport rather than growing past it: centred, an
 * over-wide child overflows both edges at once and the left half of it is
 * unreachable. On a phone it sits above the phone dock (`--dock`), and on
 * desktop `data-slot="bulk-bar-desktop"` contributes its height to `--dock`
 * so scroll containers keep focused controls clear of it. The Labels
 * menu nests a sub-menu per side (add / remove); on a phone that nesting is a
 * disclosure inline in the bar rather than a floating flyout, reusing the
 * same primitives the row action sheet turns its own sub-menus into.
 *
 * An action leaves the selection as it is, so the next one can follow it; the
 * caller drops only rows that are gone. `statuses` arrives already in pipeline
 * order.
 */
export function BulkActionsBar({
  selectedCount,
  entityLabel,
  allMatching,
  scopeLabel,
  totalMatchingCount,
  canSelectAllMatching,
  onSelectAllMatching,
  onClear,
  onPlay,
  onEnqueue,
  statuses,
  collections,
  labels,
  priorityLevels,
  fields,
  onSetStatus,
  onAddToCollection,
  onNewCollection,
  onSetLabels,
  onNewLabel,
  onSetPriority,
  onSetField,
  actions,
  onMove,
  onDelete,
}: {
  selectedCount: number;
  entityLabel: string;
  allMatching: boolean;
  /** Human-readable scope summary shown when `allMatching` is active. */
  scopeLabel?: string;
  /** Total rows matching the current filter, shown on the escalation trigger. */
  totalMatchingCount?: number;
  canSelectAllMatching: boolean;
  onSelectAllMatching: () => void;
  onClear: () => void;
  /** Plays the selection, in the order it shows. */
  onPlay?: () => Promise<void>;
  /** Adds the selection to the end of the queue, in the order it shows. */
  onEnqueue?: () => Promise<void>;
  statuses?: Status[];
  collections?: { id: number; title: string }[];
  labels?: Label[];
  /** The project's priority scale, bottom level first. */
  priorityLevels?: PriorityLevel[];
  onSetStatus?: (statusId: number) => void | Promise<void>;
  onAddToCollection?: (collectionId: number) => void | Promise<void>;
  /** Asks for the name of a collection to make of the selection. */
  onNewCollection?: () => void;
  onSetLabels?: (add: number[], remove: number[]) => void | Promise<void>;
  /** Asks for the name of a label to make and add. */
  onNewLabel?: () => void;
  onSetPriority?: (priorityId: number) => void | Promise<void>;
  /** What "Set field…" offers. */
  fields?: readonly BulkField[];
  onSetField?: (key: string, value: FieldValue) => void | Promise<void>;
  actions?: DeclaredActionItem[];
  onMove?: () => void;
  onDelete?: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const isMobile = useIsMobile();
  const desktopBarRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = desktopBarRef.current;
    if (isMobile || !el) return;

    const syncHeight = () => {
      const height = el.getBoundingClientRect().height;
      if (height > 0) {
        // Reserve the bar's measured height plus its bottom-6 (1.5rem) offset
        // and 0.5rem focus-ring clearance.
        document.body.style.setProperty(
          "--bulk-bar-height",
          `calc(${Math.ceil(height)}px + 2rem)`
        );
      }
    };

    syncHeight();
    if (typeof ResizeObserver === "undefined") {
      return () => {
        document.body.style.removeProperty("--bulk-bar-height");
      };
    }

    const observer = new ResizeObserver(syncHeight);
    observer.observe(el);
    return () => {
      observer.disconnect();
      document.body.style.removeProperty("--bulk-bar-height");
    };
  }, [isMobile]);
  const run = async (fn: () => void | Promise<void>) => {
    setBusy(true);
    try {
      await fn();
      setSheetOpen(false);
    } finally {
      setBusy(false);
    }
  };

  const canAddToCollection =
    (onAddToCollection != null && (collections?.length ?? 0) > 0) ||
    onNewCollection != null;
  const canSetLabels =
    onSetLabels != null && ((labels?.length ?? 0) > 0 || onNewLabel != null);

  const plural = `${entityLabel}${selectedCount === 1 ? "" : "s"}`;
  const countLabel = allMatching
    ? scopeLabel
      ? `All ${selectedCount} ${plural} (${scopeLabel})`
      : `All ${selectedCount} matching ${plural}`
    : `${selectedCount} ${plural} selected`;
  const selectAllLabel =
    totalMatchingCount != null
      ? `Select all ${totalMatchingCount} matching`
      : "Select all matching";

  return (
    // The bar rises from the bottom edge as a surface taking its place, and
    // leaves the way it came, a little faster and a little shorter.
    <m.div
      initial={{ opacity: 0, y: 16 }}
      animate={{
        opacity: 1,
        y: 0,
        transition: { opacity: FADE.move, y: SPRING.surface },
      }}
      exit={{ opacity: 0, y: 8, transition: LEAVE.move }}
      className="pointer-events-none fixed inset-x-0 bottom-6 z-30 flex justify-center md:pl-76 xl:pl-0 phone:bottom-[calc(var(--dock)+0.75rem)]"
    >
      {isMobile ? (
        <div
          data-slot="bulk-bar-mobile"
          className="pointer-events-auto flex h-14 max-w-[calc(100vw-1.5rem)] items-center gap-2 rounded-lg border border-glass-edge bg-glass px-3 shadow-float backdrop-blur-[20px] phone:backdrop-blur-md"
        >
          <span className="truncate text-small font-medium">{countLabel}</span>

          <BottomSheet
            title="Bulk actions"
            open={sheetOpen}
            onOpenChange={setSheetOpen}
            trigger={
              <Button
                variant="outline"
                size="sm"
                className="coarse:min-h-11"
                disabled={busy}
              >
                Actions
              </Button>
            }
          >
            <div className="border-b border-rule px-4 py-2 text-small font-medium text-ink-soft">
              {countLabel}
            </div>

            {canSelectAllMatching && !allMatching && (
              <button
                type="button"
                className={SHEET_ROW}
                onClick={() => {
                  onSelectAllMatching();
                  setSheetOpen(false);
                }}
              >
                {selectAllLabel}
              </button>
            )}

            {onPlay && (
              <button
                type="button"
                disabled={busy}
                className={SHEET_ROW}
                onClick={() => void run(onPlay)}
              >
                <PlayIcon aria-hidden />
                Play
              </button>
            )}

            {onEnqueue && (
              <button
                type="button"
                disabled={busy}
                className={SHEET_ROW}
                onClick={() => void run(onEnqueue)}
              >
                <PlaylistAdd aria-hidden />
                Add to queue
              </button>
            )}

            {onSetStatus && statuses && statuses.length > 0 && (
              <Collapsible>
                <CollapsibleTrigger
                  disabled={busy}
                  className={cn(SHEET_ROW, "justify-between")}
                >
                  <span>Set status</span>
                  <CollapsibleChevron />
                </CollapsibleTrigger>
                <CollapsibleContent>
                  {statuses.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      className={cn(SHEET_ROW, "pl-8")}
                      disabled={busy}
                      onClick={() => void run(() => onSetStatus(s.id))}
                    >
                      <StatusOption status={s} />
                    </button>
                  ))}
                </CollapsibleContent>
              </Collapsible>
            )}

            {canAddToCollection && (
              <Collapsible>
                <CollapsibleTrigger
                  disabled={busy}
                  className={cn(SHEET_ROW, "justify-between")}
                >
                  <span>Add to collection</span>
                  <CollapsibleChevron />
                </CollapsibleTrigger>
                <CollapsibleContent>
                  {onNewCollection && (
                    <button
                      type="button"
                      className={cn(SHEET_ROW, "pl-8")}
                      disabled={busy}
                      onClick={() => {
                        setSheetOpen(false);
                        onNewCollection();
                      }}
                    >
                      New collection from selection…
                    </button>
                  )}
                  {onAddToCollection &&
                    collections?.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        className={cn(SHEET_ROW, "pl-8")}
                        disabled={busy}
                        onClick={() => void run(() => onAddToCollection(c.id))}
                      >
                        {c.title}
                      </button>
                    ))}
                </CollapsibleContent>
              </Collapsible>
            )}

            {canSetLabels && (
              <Collapsible>
                <CollapsibleTrigger
                  disabled={busy}
                  className={cn(SHEET_ROW, "justify-between")}
                >
                  <span>Labels</span>
                  <CollapsibleChevron />
                </CollapsibleTrigger>
                <CollapsibleContent>
                  <LabelSubmenus
                    labels={labels ?? []}
                    onPick={(add, remove) =>
                      void run(() => onSetLabels(add, remove))
                    }
                    onNew={
                      onNewLabel &&
                      (() => {
                        setSheetOpen(false);
                        onNewLabel();
                      })
                    }
                    primitives={sheetPrimitives}
                  />
                </CollapsibleContent>
              </Collapsible>
            )}

            {onSetPriority && priorityLevels && priorityLevels.length > 0 && (
              <Collapsible>
                <CollapsibleTrigger
                  disabled={busy}
                  className={cn(SHEET_ROW, "justify-between")}
                >
                  <span>Priority</span>
                  <CollapsibleChevron />
                </CollapsibleTrigger>
                <CollapsibleContent>
                  {priorityLevels.map((level) => (
                    <button
                      key={level.id}
                      type="button"
                      className={cn(SHEET_ROW, "pl-8")}
                      disabled={busy}
                      onClick={() => void run(() => onSetPriority(level.id))}
                    >
                      <PriorityBadge level={level} />
                    </button>
                  ))}
                </CollapsibleContent>
              </Collapsible>
            )}

            {onSetField && fields && fields.length > 0 && (
              <MobileSetFieldSection
                fields={fields}
                disabled={busy}
                onApply={(key, value) => run(() => onSetField(key, value))}
              />
            )}

            {actions?.map(({ id, label, onSelect }) => (
              <button
                key={id}
                type="button"
                disabled={busy}
                className={SHEET_ROW}
                onClick={() => void run(onSelect)}
              >
                {label}
              </button>
            ))}

            {onMove && (
              <button
                type="button"
                disabled={busy}
                className={SHEET_ROW}
                onClick={() => {
                  setSheetOpen(false);
                  onMove();
                }}
              >
                Move to project…
              </button>
            )}

            {onDelete && (
              <button
                type="button"
                disabled={busy}
                className={cn(SHEET_ROW, "text-destructive")}
                onClick={() => {
                  setSheetOpen(false);
                  onDelete();
                }}
              >
                Delete
              </button>
            )}

            <SheetCancelRow />
          </BottomSheet>

          <Button
            variant="ghost"
            size="icon"
            className="coarse:size-11"
            aria-label="Clear selection"
            onClick={onClear}
          >
            <X size={16} />
          </Button>
        </div>
      ) : (
        <div
          ref={desktopBarRef}
          data-slot="bulk-bar-desktop"
          className="pointer-events-auto flex max-w-[calc(100vw-1.5rem)] flex-wrap items-center justify-center gap-2 rounded-lg border border-glass-edge bg-glass px-3 py-2 shadow-float backdrop-blur-[20px] phone:backdrop-blur-md"
        >
          <span className="text-small font-medium">{countLabel}</span>

          {canSelectAllMatching && !allMatching && (
            <Button variant="link" size="sm" onClick={onSelectAllMatching}>
              {selectAllLabel}
            </Button>
          )}

          {onPlay && (
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => void run(onPlay)}
            >
              <PlayIcon aria-hidden />
              Play
            </Button>
          )}

          {onEnqueue && (
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => void run(onEnqueue)}
            >
              Add to queue
            </Button>
          )}

          {onSetStatus && statuses && statuses.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="sm" disabled={busy}>
                  Set status
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="center"
                className="max-h-72 overflow-y-auto"
              >
                {statuses.map((s) => (
                  <DropdownMenuItem
                    key={s.id}
                    onClick={() => void run(() => onSetStatus(s.id))}
                  >
                    <StatusOption status={s} />
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}

          {canAddToCollection && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="sm" disabled={busy}>
                  Add to collection
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="center"
                className="max-h-72 max-w-72 min-w-56 overflow-y-auto"
              >
                {onNewCollection && (
                  <DropdownMenuItem onClick={onNewCollection}>
                    New collection from selection…
                  </DropdownMenuItem>
                )}
                {onAddToCollection &&
                  collections?.map((c) => (
                    <DropdownMenuItem
                      key={c.id}
                      onClick={() => void run(() => onAddToCollection(c.id))}
                    >
                      <span className="truncate">{c.title}</span>
                    </DropdownMenuItem>
                  ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}

          {canSetLabels && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="sm" disabled={busy}>
                  Labels
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="center">
                <LabelSubmenus
                  labels={labels ?? []}
                  onPick={(add, remove) =>
                    void run(() => onSetLabels(add, remove))
                  }
                  onNew={onNewLabel}
                  primitives={DROPDOWN_PRIMITIVES}
                />
              </DropdownMenuContent>
            </DropdownMenu>
          )}

          {onSetPriority && priorityLevels && priorityLevels.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="sm" disabled={busy}>
                  Priority
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="center"
                className="max-h-72 overflow-y-auto"
              >
                {priorityLevels.map((level) => (
                  <DropdownMenuItem
                    key={level.id}
                    onClick={() => void run(() => onSetPriority(level.id))}
                  >
                    <PriorityBadge level={level} />
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}

          {onSetField && fields && fields.length > 0 && (
            <SetFieldPopover
              fields={fields}
              disabled={busy}
              onApply={(key, value) => run(() => onSetField(key, value))}
            />
          )}

          {actions?.map(({ id, label, onSelect }) => (
            <Button
              key={id}
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => void run(onSelect)}
            >
              {label}
            </Button>
          ))}

          {onMove && (
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={onMove}
            >
              Move to project…
            </Button>
          )}

          {onDelete && (
            <Button
              variant="destructive"
              size="sm"
              disabled={busy}
              onClick={onDelete}
            >
              Delete
            </Button>
          )}

          <Button
            variant="ghost"
            size="icon"
            className="coarse:size-11"
            aria-label="Clear selection"
            onClick={onClear}
          >
            <X size={16} />
          </Button>
        </div>
      )}
    </m.div>
  );
}
