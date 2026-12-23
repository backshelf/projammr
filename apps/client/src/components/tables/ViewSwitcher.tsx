"use client";

import { useCommandScope } from "@/components/commands/provider";
import { VIEW_SCOPE, type ViewSurface } from "@/components/commands/views";
import { TABLE_PARAM } from "@/lib/table-params";
import { LayoutBoard, LayoutList } from "@backshelf/icons";
import { Tabs, TabsList, TabsTrigger } from "@workspace/ui/components/tabs";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useMemo, useOptimistic, useTransition } from "react";

export type TableView = ViewSurface["current"];

/**
 * Toggles which surface renders the rows. A real navigation rather than
 * client state — the module page decides which component to render for the
 * current `view` param, so switching views goes through the router like any
 * other table-state change.
 *
 * While mounted it holds the `view` command scope, whose `b` key makes the
 * same switch to the other option. It renders only on pages that have a
 * board, so the key does nothing elsewhere.
 */
export function ViewSwitcher({ current }: { current: TableView }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [isPending, startTransition] = useTransition();
  const [optimisticView, setOptimisticView] = useOptimistic(current);

  const setView = useCallback(
    (view: string) => {
      const next = view as TableView;
      const params = new URLSearchParams(searchParams.toString());
      // Always set, never delete: a deleted `view` would leave a bare URL,
      // which a fresh load would redirect. A switch is never bare.
      params.set(TABLE_PARAM.view, next);
      startTransition(() => {
        setOptimisticView(next);
        router.push(`${pathname}?${params.toString()}`, { scroll: false });
      });
    },
    [router, pathname, searchParams, setOptimisticView]
  );

  const surface = useMemo<ViewSurface>(
    () => ({
      current: optimisticView,
      toggle: () => setView(optimisticView === "list" ? "board" : "list"),
    }),
    [optimisticView, setView]
  );
  useCommandScope(VIEW_SCOPE, surface, true);

  return (
    <Tabs
      value={optimisticView}
      onValueChange={setView}
      data-pending={isPending ? "" : undefined}
      aria-busy={isPending || undefined}
    >
      <TabsList
        variant="line"
        data-pending={isPending ? "" : undefined}
        className="motion-ink data-pending:opacity-75"
      >
        <TabsTrigger value="list">
          <LayoutList />
          List
        </TabsTrigger>
        <TabsTrigger value="board">
          <LayoutBoard />
          Board
        </TabsTrigger>
      </TabsList>
    </Tabs>
  );
}
