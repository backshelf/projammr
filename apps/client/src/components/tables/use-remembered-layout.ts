"use client";

import {
  defaultLayoutQuery,
  forgetLayout,
  lastLayoutOf,
  layoutQueryOf,
  rememberLayout,
  type TablePlace,
} from "@/lib/table-layout";
import { useSetting, useUserSettingsWrite } from "@/lib/settings/provider";
import type { TableEntityKind } from "@workspace/api/api";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
} from "react";
import { toast } from "sonner";

import type { TableStateSource } from "./DataTable";

/** How long a layout rests before it is stored, so a column drag is one write. */
const REMEMBER_DELAY_MS = 500;

/**
 * `source`, remembering how the viewer leaves the table: each sort, grouping
 * or column change they make is kept in their own settings for the next visit
 * (`tables.lastLayouts`). A layout that merely arrives, from a link or the
 * back button, is not. `resetView` forgets it and returns to the layout their
 * settings give the kind, and `saveAsDefault` makes this layout that one.
 *
 * Only the kind's own list offers `saveAsDefault`: the settings behind it
 * describe that list, not a table inside another page.
 */
export function useRememberedLayout(
  source: TableStateSource,
  {
    kind,
    projectId,
    place,
  }: {
    kind: TableEntityKind;
    projectId: number;
    /** `undefined` for a table that remembers nothing. */
    place: TablePlace | undefined;
  }
): TableStateSource {
  const { state, viewQuery, applyViewQuery, layoutTouchedRef } = source;
  const layouts = useSetting("tables.lastLayouts");
  const write = useUserSettingsWrite();
  const latestRef = useRef({ layouts, write, projectId, place });
  useLayoutEffect(() => {
    latestRef.current = { layouts, write, projectId, place };
  });

  const waitingRef = useRef<{
    layout: string;
    timer: ReturnType<typeof setTimeout>;
  } | null>(null);

  const store = useCallback(() => {
    if (!waitingRef.current) return;
    const { layout, timer } = waitingRef.current;
    clearTimeout(timer);
    waitingRef.current = null;
    const now = latestRef.current;
    if (!now.place) return;
    now
      .write({
        "tables.lastLayouts": rememberLayout(
          now.layouts,
          now.projectId,
          now.place,
          { layout }
        ),
      })
      // The table itself is as they left it; only the next visit would miss it.
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!layoutTouchedRef.current) return;
    layoutTouchedRef.current = false;
    if (waitingRef.current) clearTimeout(waitingRef.current.timer);
    // `store` clears it, on the next change or on the way out; a cleanup here
    // would drop a change still waiting whenever the table renders again.
    // eslint-disable-next-line @eslint-react/web-api-no-leaked-timeout
    const timer = setTimeout(store, REMEMBER_DELAY_MS);
    waitingRef.current = { layout: layoutQueryOf(viewQuery()), timer };
  }, [state, viewQuery, layoutTouchedRef, store]);

  // Sorting a list and walking straight off it still counts.
  useEffect(() => store, [store]);

  const columns = useSetting(`tables.${kind}Columns`);
  const sort = useSetting(`tables.${kind}Sort`);
  const grouping = useSetting(`tables.${kind}Grouping`);
  const isOwnList = place === kind;

  const resetView = useCallback(() => {
    applyViewQuery(
      isOwnList
        ? defaultLayoutQuery(kind, {
            [`tables.${kind}Columns`]: columns,
            [`tables.${kind}Sort`]: sort,
            [`tables.${kind}Grouping`]: grouping,
          } as Parameters<typeof defaultLayoutQuery>[1])
        : ""
    );
    layoutTouchedRef.current = false;
    if (waitingRef.current) clearTimeout(waitingRef.current.timer);
    waitingRef.current = null;
    const now = latestRef.current;
    if (!place || !lastLayoutOf(now.layouts, projectId, place)) return;
    now
      .write({
        "tables.lastLayouts": forgetLayout(now.layouts, place, projectId),
      })
      .catch(() => {});
  }, [
    applyViewQuery,
    layoutTouchedRef,
    isOwnList,
    kind,
    place,
    projectId,
    columns,
    sort,
    grouping,
  ]);

  const saveAsDefault = useCallback(async () => {
    const params = new URLSearchParams(viewQuery());
    try {
      await write({
        [`tables.${kind}Columns`]: state.columnVisibility,
        [`tables.${kind}Sort`]: params.get("sort") ?? "",
        [`tables.${kind}Grouping`]: params.get("group") ?? "",
      });
      toast.success("Saved as your default layout");
    } catch {
      toast.error("Couldn't save your default layout");
    }
  }, [write, kind, state.columnVisibility, viewQuery]);

  return useMemo(
    () => ({
      ...source,
      resetView,
      saveAsDefault: isOwnList ? saveAsDefault : undefined,
    }),
    [source, resetView, saveAsDefault, isOwnList]
  );
}
