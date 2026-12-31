"use client";

import { SHEET_ROW } from "@/components/dock/BottomSheet";
import { useDeleteGate } from "@/hooks/use-delete-gate";
import { filterViewQuery } from "@/lib/table-params";
import { ArrowDown, ArrowUp, Check, StarFilled } from "@backshelf/icons";
import type { Facets, SavedView } from "@workspace/api/api";
import { Button } from "@workspace/ui/components/button";
import {
  Collapsible,
  CollapsibleChevron,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@workspace/ui/components/collapsible";
import { ConfirmDeleteDialog } from "@workspace/ui/components/confirm-delete-dialog";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@workspace/ui/components/sheet";
import { LABEL } from "@workspace/ui/lib/shell";
import { cn } from "@workspace/ui/lib/utils";
import { type ReactNode, useState } from "react";

import {
  filterControl,
  filterPatch,
  filterSummary,
  filterValue,
  listedOptions,
  memberValues,
  toggleMember,
} from "../filter-controls";
import type {
  ChoiceFilterConfig,
  FilterColumnConfig,
  SavedViewsConfig,
} from "../generic-table-types";
import { SaveViewForm } from "../SaveViewForm";
import { SavedViewName } from "../SavedViewName";
import { SavedViewRowExtras } from "../SavedViewRowExtras";
import { useActiveView } from "../use-active-view";
import type { ColumnFilterState } from "../use-table-url-state";
import type { DefaultSort } from "../shown-sort";
import {
  filterSheetLabel,
  sortRowsFrom,
  type SortableColumn,
} from "./filter-sheet";

const NO_VIEWS: SavedView[] = [];

const SECTION_LABEL = cn(LABEL, "px-4 pt-4 pb-1 text-ink-soft");

/** A disclosure row's current value, shown collapsed beside its chevron. */
function ValueSummary({ children }: { children: ReactNode }) {
  return (
    <span className="ml-auto truncate pl-2 text-ink-soft">{children}</span>
  );
}

/** A row whose state is a tick — the shape both an option and a toggle take. */
function CheckRow({
  role,
  checked,
  onSelect,
  children,
  trailing,
  className,
}: {
  role: "radio" | "checkbox" | "switch";
  checked: boolean;
  onSelect: () => void;
  children: ReactNode;
  trailing?: ReactNode;
  className?: string;
}) {
  return (
    <button
      type="button"
      role={role}
      aria-checked={checked}
      className={cn(SHEET_ROW, "justify-between", className)}
      onClick={onSelect}
    >
      <span className="flex min-w-0 flex-1 items-center gap-2 truncate">
        <Check
          className={cn("size-4 shrink-0 text-art", !checked && "opacity-0")}
        />
        <span className="truncate">{children}</span>
      </span>
      {trailing}
    </button>
  );
}

function RadioRow(
  props: Omit<Parameters<typeof CheckRow>[0], "role" | "className">
) {
  return <CheckRow role="radio" className="pl-8" {...props} />;
}

/**
 * A choice filter's options: a radio list for one value, a list of ticks for a
 * membership, each with its count unless the filter keeps none.
 */
function ChoiceOptions({
  config,
  value,
  counts,
  onChange,
}: {
  config: ChoiceFilterConfig;
  value: string | null;
  counts?: Record<string, number>;
  onChange: (value: string | null) => void;
}) {
  const members = memberValues(value, config.multiple);
  return (
    <CollapsibleContent
      role={config.multiple ? "group" : "radiogroup"}
      aria-label={config.label}
    >
      <RadioRow checked={value == null} onSelect={() => onChange(null)}>
        Any
      </RadioRow>
      {config.shortcuts?.map((shortcut) => (
        <RadioRow
          key={shortcut.label}
          checked={value === shortcut.value}
          onSelect={() => onChange(shortcut.value)}
        >
          {shortcut.label}
        </RadioRow>
      ))}
      {listedOptions(config, members).map((option) => (
        <CheckRow
          key={option.value}
          role={config.multiple ? "checkbox" : "radio"}
          className="pl-8"
          checked={members.includes(option.value)}
          onSelect={() =>
            onChange(
              config.multiple ? toggleMember(value, option.value) : option.value
            )
          }
          trailing={
            !counts || config.counted === false ? undefined : (
              <span className="text-micro text-ink-soft tabular-nums">
                {counts[option.value] ?? 0}
              </span>
            )
          }
        >
          {option.label}
        </CheckRow>
      ))}
    </CollapsibleContent>
  );
}

/**
 * One filter as a disclosure row: its label and what it holds, opening onto
 * its options, or onto its form for a filter that is typed (a range, text).
 */
function FilterDisclosure({
  config,
  value,
  counts,
  onChange,
}: {
  config: FilterColumnConfig;
  value: string | null;
  counts?: Record<string, number>;
  onChange: (value: string | null) => void;
}) {
  const control = filterControl(config);
  const Form = control.Form;
  return (
    <Collapsible>
      <CollapsibleTrigger className={cn(SHEET_ROW, "justify-between")}>
        <span className="truncate">{config.label}</span>
        <ValueSummary>{filterSummary(config, value) ?? "Any"}</ValueSummary>
        <CollapsibleChevron />
      </CollapsibleTrigger>
      {"options" in config ? (
        <ChoiceOptions
          config={config}
          value={value}
          counts={counts}
          onChange={onChange}
        />
      ) : (
        Form && (
          <CollapsibleContent className="px-4 pt-1 pb-3">
            <Form config={config} value={value} onChange={onChange} touch />
          </CollapsibleContent>
        )
      )}
    </Collapsible>
  );
}

export type FilterSheetProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  filterColumns?: FilterColumnConfig[];
  columnFilters: ColumnFilterState;
  facets?: Facets;
  onFiltersChange: (patch: Record<string, string | null>) => void;
  sortColumns: SortableColumn[];
  /** The order shown while no column is sorted. */
  defaultSort?: DefaultSort;
  groupByOptions?: { id: string; label: string }[];
  activeGroupKey: string | null;
  /** Given wherever `groupByOptions` is. */
  onGroupChange?: (id: string | null) => void;
  savedViews?: SavedViewsConfig;
  onApplyView: (query: string) => void;
  viewQuery: () => string;
  /** A board's empty columns, which it can leave out. */
  emptyColumns?: EmptyColumns;
  /** Ticking rows for a bulk action, on a list that has one. */
  selection?: { active: boolean; onToggle: () => void };
};

/** The columns of a board with no cards in them, and whether they are hidden. */
export type EmptyColumns = {
  count: number;
  hidden: boolean;
  onToggle: () => void;
};

/**
 * The phone replacement for the desktop toolbar's separate menus: the sort
 * order, every filter, grouping, saved views, a board's empty columns and
 * select mode in one bottom sheet, opened by `FilterSheetButton`. Every control writes
 * through the same state the desktop menus use — there is no second copy of
 * filter, grouping or saved-view state for a phone to drift out of sync with.
 */
export function FilterSheet({
  open,
  onOpenChange,
  filterColumns,
  columnFilters,
  facets,
  onFiltersChange,
  sortColumns,
  defaultSort,
  groupByOptions,
  activeGroupKey,
  onGroupChange,
  savedViews,
  onApplyView,
  viewQuery,
  emptyColumns,
  selection,
}: FilterSheetProps) {
  const sortRows = sortRowsFrom(sortColumns, defaultSort);
  const deletion = useDeleteGate<SavedView>("savedView", (view) =>
    savedViews?.onDelete(view.id)
  );
  const query = viewQuery();
  const active = useActiveView(savedViews?.views ?? NO_VIEWS, query);
  const [renamingId, setRenamingId] = useState<number | null>(null);

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="bottom"
        className="h-auto max-h-[85dvh] gap-0 rounded-t-lg p-0"
      >
        <SheetHeader className="flex-row items-center justify-between border-b border-rule px-4 py-3 pr-12">
          <SheetTitle className="text-small">
            {filterSheetLabel(filterColumns)}
          </SheetTitle>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="coarse:min-h-11"
            onClick={() => onApplyView("")}
          >
            Reset all
          </Button>
        </SheetHeader>
        <div className="flex-1 overflow-y-auto overscroll-contain pb-4">
          {sortRows.length > 0 && (
            <section>
              <h2 className={SECTION_LABEL}>Sort</h2>
              {sortRows.map((row) => {
                const Icon =
                  row.direction === "asc"
                    ? ArrowUp
                    : row.direction === "desc"
                      ? ArrowDown
                      : null;
                const directionLabel =
                  row.direction === "asc"
                    ? "ascending"
                    : row.direction === "desc"
                      ? "descending"
                      : "not sorted";
                return (
                  <button
                    key={row.id}
                    type="button"
                    className={cn(SHEET_ROW, "justify-between")}
                    aria-label={`Sort by ${row.label}, ${directionLabel}`}
                    onClick={row.toggle}
                  >
                    <span className="truncate">{row.label}</span>
                    {Icon ? (
                      <Icon className="size-4 shrink-0 text-art" />
                    ) : null}
                  </button>
                );
              })}
            </section>
          )}

          {filterColumns && filterColumns.length > 0 && (
            <section>
              <h2 className={SECTION_LABEL}>Filters</h2>
              {filterColumns.map((fc) => (
                <FilterDisclosure
                  key={fc.param}
                  config={fc}
                  value={filterValue(fc, columnFilters)}
                  counts={facets && (facets[fc.param] ?? {})}
                  onChange={(value) => onFiltersChange(filterPatch(fc, value))}
                />
              ))}
            </section>
          )}

          {groupByOptions && groupByOptions.length > 0 && (
            <section>
              <h2 className={SECTION_LABEL}>Group by</h2>
              <div role="radiogroup" aria-label="Group by">
                <RadioRow
                  checked={activeGroupKey == null}
                  onSelect={() => onGroupChange?.(null)}
                >
                  None
                </RadioRow>
                {groupByOptions.map((option) => (
                  <RadioRow
                    key={option.id}
                    checked={activeGroupKey === option.id}
                    onSelect={() => onGroupChange?.(option.id)}
                  >
                    {option.label}
                  </RadioRow>
                ))}
              </div>
            </section>
          )}

          {savedViews && (
            <section>
              <h2 className={SECTION_LABEL}>Views</h2>
              {savedViews.views.map((view) => (
                <div key={view.id} className={cn(SHEET_ROW, "gap-2")}>
                  {view.id === savedViews.defaultViewId && (
                    <span title="Default view" className="shrink-0 text-art">
                      <StarFilled aria-hidden size={16} />
                      <span className="sr-only">Default view</span>
                    </span>
                  )}
                  {view.id === renamingId ? (
                    <SavedViewName
                      name={view.name}
                      onSave={(name) => savedViews.onEdit(view.id, { name })}
                      onEnd={() => setRenamingId(null)}
                    />
                  ) : (
                    <button
                      type="button"
                      aria-current={view.id === active?.view.id || undefined}
                      className="min-w-0 flex-1 truncate text-left aria-current:font-semibold"
                      onClick={() => {
                        onApplyView(view.config.query);
                        onOpenChange(false);
                      }}
                    >
                      {view.name}
                      {active?.changed && view.id === active.view.id && (
                        <span className="text-ink-soft"> (changed)</span>
                      )}
                    </button>
                  )}
                  <SavedViewRowExtras
                    view={view}
                    me={savedViews.me}
                    iconSize={16}
                    onRename={setRenamingId}
                    onUpdate={
                      filterViewQuery(view.config.query) === query
                        ? undefined
                        : (id) => void savedViews.onEdit(id, { query })
                    }
                    onShare={savedViews.onShare}
                    onRequestDelete={deletion.request}
                    isDefault={view.id === savedViews.defaultViewId}
                    onSetDefault={savedViews.onSetDefault}
                    onClearDefault={savedViews.onClearDefault}
                  />
                </div>
              ))}
              <Collapsible>
                <CollapsibleTrigger className={cn(SHEET_ROW, "text-art")}>
                  Save current view…
                </CollapsibleTrigger>
                <CollapsibleContent className="px-4 pb-3">
                  <SaveViewForm
                    onSave={(name) => savedViews.onSave(name, query)}
                  />
                </CollapsibleContent>
              </Collapsible>
            </section>
          )}

          {emptyColumns && (
            <section>
              <h2 className={SECTION_LABEL}>Columns</h2>
              <CheckRow
                role="switch"
                checked={!emptyColumns.hidden}
                onSelect={emptyColumns.onToggle}
                trailing={
                  <span className="text-micro text-ink-soft tabular-nums">
                    {emptyColumns.count}
                  </span>
                }
              >
                Show empty columns
              </CheckRow>
            </section>
          )}

          {selection && (
            <section>
              <h2 className={SECTION_LABEL}>Select</h2>
              <CheckRow
                role="switch"
                checked={selection.active}
                onSelect={() => {
                  selection.onToggle();
                  onOpenChange(false);
                }}
              >
                Select rows
              </CheckRow>
            </section>
          )}
        </div>
      </SheetContent>
      {savedViews && (
        <ConfirmDeleteDialog
          {...deletion.dialog}
          title={`Delete "${deletion.pending?.name}"?`}
        />
      )}
    </Sheet>
  );
}
