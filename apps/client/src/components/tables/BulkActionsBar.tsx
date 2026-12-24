"use client";

import {
  BottomSheet,
  SHEET_ROW,
  SheetCancelRow,
} from "@/components/dock/BottomSheet";
import { fieldKind } from "@/fields";
import { customFieldKey, kindForField } from "@/fields/custom-field";
import type { FieldValue } from "@/fields/types";
import { Check, X } from "@backshelf/icons";
import type {
  CustomField,
  Label,
  PriorityLevel,
  Status,
} from "@workspace/api/api";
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
import { type FormEvent, useEffect, useId, useRef, useState } from "react";

import { sheetPrimitives } from "./cards/RowActionSheet";
import { PriorityBadge } from "./Priority";
import { SetFieldPopover } from "./SetFieldPopover";
import type { ActionPrimitives, DeclaredActionItem } from "./RowActions";
import { StatusOption } from "./RowActions";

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
  fields: readonly CustomField[];
  disabled?: boolean;
  onApply: (key: string, value: FieldValue) => void | Promise<void>;
}) {
  const [fieldId, setFieldId] = useState<string>(() =>
    String(fields[0]?.id ?? "")
  );
  const [raw, setRaw] = useState("");
  const [error, setError] = useState<string | null>(null);
  const id = useId();

  const field = fields.find((f) => String(f.id) === fieldId) ?? fields[0];
  const config = field && kindForField(field);
  const kind = config && fieldKind(config.type);
  const DraftInput = kind?.DraftInput;

  const apply = async (event: FormEvent) => {
    event.preventDefault();
    if (!field || !config || !kind) return;
    const parsed = kind.parse(raw, config);
    if (!parsed.ok) {
      setError(parsed.error);
      return;
    }
    await onApply(customFieldKey(field), parsed.value);
    setRaw("");
    setError(null);
  };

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
                  const selected = String(candidate.id) === String(field?.id);
                  return (
                    <button
                      key={candidate.id}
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
                      onClick={() => {
                        setFieldId(String(candidate.id));
                        setRaw("");
                        setError(null);
                      }}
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
                    onClick={() => {
                      setRaw("");
                      setError(null);
                    }}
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
                        onClick={() => {
                          setRaw(option.label);
                          setError(null);
                        }}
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
                <div
                  className={kind.entry === "toggle" ? undefined : "*:w-full"}
                >
                  <DraftInput
                    key={field.id}
                    id={`${id}-value`}
                    raw={raw}
                    config={config}
                    onChange={(next) => {
                      setRaw(next);
                      setError(null);
                    }}
                    invalid={error !== null}
                    aria-describedby={`${id}-note`}
                    aria-labelledby={`${id}-value-label`}
                  />
                </div>
              )}
              <p
                id={`${id}-note`}
                role={error ? "alert" : undefined}
                className={cn(
                  "text-micro text-pretty",
                  error ? "text-danger" : "text-ink-soft"
                )}
              >
                {error ??
                  (kind.entry === "toggle"
                    ? "Ticked or not, every row takes this state."
                    : "Leave it empty to clear the field.")}
              </p>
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
 * listing every project label. The same list either way — a bulk target
 * carries no per-row label state to tick against — so adding and removing
 * are two mirrored lists rather than one with a mixed state.
 *
 * Generic over `ActionPrimitives` so the desktop dropdown and the phone
 * disclosure host the identical list; only the primitives differ.
 */
function LabelSubmenus({
  labels,
  onPick,
  primitives,
}: {
  labels: Label[];
  onPick: (add: number[], remove: number[]) => void;
  primitives: Pick<
    ActionPrimitives,
    "Item" | "Sub" | "SubTrigger" | "SubContent"
  >;
}) {
  const { Item, Sub, SubTrigger, SubContent } = primitives;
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
 * `statuses` arrives already in pipeline order.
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
  statuses,
  collections,
  labels,
  priorityLevels,
  fields,
  onSetStatus,
  onAddToCollection,
  onSetLabels,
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
  statuses?: Status[];
  collections?: { id: number; title: string }[];
  labels?: Label[];
  /** The project's priority scale, bottom level first. */
  priorityLevels?: PriorityLevel[];
  onSetStatus?: (statusId: number) => void | Promise<void>;
  onAddToCollection?: (collectionId: number) => void | Promise<void>;
  onSetLabels?: (add: number[], remove: number[]) => void | Promise<void>;
  onSetPriority?: (priorityId: number) => void | Promise<void>;
  /** The project's custom fields, offered by "Set field…". */
  fields?: readonly CustomField[];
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

            {onAddToCollection && collections && collections.length > 0 && (
              <Collapsible>
                <CollapsibleTrigger
                  disabled={busy}
                  className={cn(SHEET_ROW, "justify-between")}
                >
                  <span>Add to collection</span>
                  <CollapsibleChevron />
                </CollapsibleTrigger>
                <CollapsibleContent>
                  {collections.map((c) => (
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

            {onSetLabels && (
              <Collapsible>
                <CollapsibleTrigger
                  disabled={busy || !labels || labels.length === 0}
                  className={cn(SHEET_ROW, "justify-between")}
                >
                  <span>
                    {labels && labels.length > 0 ? "Labels" : "No labels yet"}
                  </span>
                  {labels && labels.length > 0 && <CollapsibleChevron />}
                </CollapsibleTrigger>
                {labels && labels.length > 0 && (
                  <CollapsibleContent>
                    <LabelSubmenus
                      labels={labels}
                      onPick={(add, remove) =>
                        void run(() => onSetLabels(add, remove))
                      }
                      primitives={sheetPrimitives}
                    />
                  </CollapsibleContent>
                )}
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

          {onAddToCollection && collections && collections.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="sm" disabled={busy}>
                  Add to collection
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="center"
                className="max-h-72 overflow-y-auto"
              >
                {collections.map((c) => (
                  <DropdownMenuItem
                    key={c.id}
                    onClick={() => void run(() => onAddToCollection(c.id))}
                  >
                    {c.title}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}

          {onSetLabels && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy || !labels || labels.length === 0}
                >
                  {labels && labels.length > 0 ? "Labels" : "No labels yet"}
                </Button>
              </DropdownMenuTrigger>
              {labels && labels.length > 0 && (
                <DropdownMenuContent align="center">
                  <LabelSubmenus
                    labels={labels}
                    onPick={(add, remove) =>
                      void run(() => onSetLabels(add, remove))
                    }
                    primitives={{
                      Item: DropdownMenuItem,
                      Sub: DropdownMenuSub,
                      SubTrigger: DropdownMenuSubTrigger,
                      SubContent: DropdownMenuSubContent,
                    }}
                  />
                </DropdownMenuContent>
              )}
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
