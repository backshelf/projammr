"use client";

import { useDialogLoader } from "@/hooks/use-dialog-loader";
import { Search as SearchIcon, X } from "@backshelf/icons";
import type { ActionError } from "@workspace/api/api";
import { Input } from "@workspace/ui/components/input";
import { Spinner } from "@workspace/ui/components/spinner";
import { StatusChip } from "@workspace/ui/components/status-chip";
import { cn } from "@workspace/ui/lib/utils";
import { type ReactNode, useMemo, useState } from "react";

import { InlineLoadError } from "./InlineLoadError";

/** Loads the pickable items plus, optionally, the ids already linked to the target. */
export type PickerLoad<T> = () => Promise<
  { items: T[]; linkedIds?: Iterable<number> } | ActionError
>;

/**
 * A searchable list of records to link to something: loads once, filters and
 * ranks as the user types (`matches` may return either a boolean or a numeric
 * relevance score), marks what is already linked, and runs `onPick` for a row.
 * A successful pick marks its row linked; `onPick` owns whatever the app
 * needs to refresh after that.
 */
export function EntityPicker<T extends { id: number }>({
  load,
  matches,
  renderRow,
  onPick,
  placeholder,
  emptyLabel,
  linkedChip = "Linked",
  exclude,
  singleSelect = false,
  resetKey,
}: {
  load: PickerLoad<T>;
  matches: (item: T, query: string) => boolean | number;
  renderRow: (item: T) => ReactNode;
  /** Persists the pick. Returns whether it succeeded. */
  onPick: (item: T) => Promise<boolean>;
  placeholder: string;
  /** Shown when nothing is loaded at all (as opposed to nothing matching). */
  emptyLabel: string;
  /** What a row that cannot be picked says, when it is not simply linked. */
  linkedChip?: string;
  /** Rows to leave out entirely (the target itself). */
  exclude?: (item: T) => boolean;
  /** Replace the linked set on pick instead of adding to it (single-target links). */
  singleSelect?: boolean;
  /** Changing this key clears transient picked-state markers (e.g. switching relation type). */
  resetKey?: string | number | null;
}) {
  const { status, data, error, retry } = useDialogLoader(load, {
    fallbackError: "Could not load items.",
  });
  const items = data?.items ?? null;
  const [linked, setLinked] = useState<Set<number>>(() => new Set());
  const [search, setSearch] = useState("");
  const [pendingId, setPendingId] = useState<number | null>(null);

  const [lastData, setLastData] = useState(data);
  if (lastData !== data) {
    setLastData(data);
    setLinked(new Set(data?.linkedIds));
  }

  const [lastResetKey, setLastResetKey] = useState(resetKey);
  if (lastResetKey !== resetKey) {
    setLastResetKey(resetKey);
    setLinked(new Set());
  }

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = (items ?? []).filter((item) => !exclude?.(item));
    if (!q) return list;

    const scored: { item: T; score: number; index: number }[] = [];
    for (let index = 0; index < list.length; index++) {
      const item = list[index]!;
      const hit = matches(item, q);
      const score = typeof hit === "number" ? hit : hit ? 1 : 0;
      if (score > 0) scored.push({ item, score, index });
    }
    scored.sort((a, b) => b.score - a.score || a.index - b.index);
    return scored.map(({ item }) => item);
  }, [items, search, matches, exclude]);

  const pick = async (item: T) => {
    setPendingId(item.id);
    const ok = await onPick(item);
    setPendingId(null);
    if (!ok) return;
    setLinked((prev) =>
      singleSelect ? new Set([item.id]) : new Set(prev).add(item.id)
    );
  };

  if (status === "error") {
    return (
      <div className="py-2">
        <InlineLoadError
          message={error ?? "Could not load items."}
          onRetry={retry}
        />
      </div>
    );
  }

  if (status !== "ready") {
    return (
      <div className="flex items-center justify-center py-8">
        <Spinner />
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="relative">
        <SearchIcon
          aria-hidden
          className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-ink-faint"
        />
        <Input
          placeholder={placeholder}
          aria-label={placeholder}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape" && search !== "") {
              e.preventDefault();
              e.stopPropagation();
              setSearch("");
            }
          }}
          className={cn("pl-8 caret-art", search && "pr-8")}
          autoFocus
        />
        {search && (
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => setSearch("")}
            className="absolute top-1/2 right-1.5 flex size-6 -translate-y-1/2 cursor-pointer items-center justify-center rounded-sm text-ink-faint motion-ink hover:text-ink"
          >
            <X className="size-3.5" aria-hidden />
          </button>
        )}
      </div>
      {visible.length === 0 ? (
        <p className="py-6 text-center text-small text-ink-soft">
          {search.trim() ? "Nothing matches your search." : emptyLabel}
        </p>
      ) : (
        <ul className="max-h-[24rem] overflow-y-auto">
          {visible.map((item) => {
            const isLinked = linked.has(item.id);
            return (
              <li key={item.id}>
                <button
                  type="button"
                  disabled={isLinked || pendingId !== null}
                  onClick={() => void pick(item)}
                  className={cn(
                    "flex min-h-10 w-full cursor-pointer items-center gap-2.5 border-t border-rule px-2 py-2 text-left text-small first:border-t-0 coarse:min-h-11",
                    "motion-ink hover:bg-[color-mix(in_oklab,var(--ink)_4%,transparent)]",
                    "disabled:cursor-default disabled:hover:bg-transparent",
                    isLinked && "text-ink-faint"
                  )}
                >
                  <span className="flex min-w-0 flex-1 items-center gap-2.5">
                    {renderRow(item)}
                  </span>
                  {pendingId === item.id ? (
                    <Spinner className="size-3.5" />
                  ) : isLinked ? (
                    <StatusChip flag colour="var(--ink-soft)">
                      {linkedChip}
                    </StatusChip>
                  ) : null}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** The secondary text beside a picker row's title. */
export function PickerDetail({ children }: { children: ReactNode }) {
  return (
    <span className="truncate font-mono text-micro text-ink-soft tabular-nums">
      {children}
    </span>
  );
}
