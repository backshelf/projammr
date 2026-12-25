"use client";

import type { LastLayouts } from "@/lib/table-layout";
import { Button } from "@workspace/ui/components/button";
import { pluralizeCount } from "@workspace/session-diff/format";
import {
  describedByOf,
  labelIdOf,
  type ControlOf,
  type SettingControlProps,
} from "../types";

/**
 * `tables.lastLayouts`: how many tables open the way they were left, with one
 * button to start them all afresh. The layouts themselves are made on the
 * tables, where they can be seen.
 */
export function TableLayoutsControl({
  value,
  onChange,
  disabled,
  id,
}: SettingControlProps<unknown, ControlOf<"custom">>) {
  const layouts = (value ?? {}) as LastLayouts;
  const count = Object.values(layouts).reduce(
    (sum, places) => sum + Object.keys(places).length,
    0
  );

  return (
    <div
      id={id}
      role="group"
      aria-labelledby={labelIdOf(id)}
      aria-describedby={describedByOf(id)}
      className="flex w-full max-w-72 items-center justify-between gap-2"
    >
      <span className="text-small text-ink-soft">
        {count === 0 ? "None yet" : pluralizeCount(count, "table")}
      </span>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        disabled={disabled || count === 0}
        aria-label="Forget every remembered table layout"
        onClick={() => onChange({})}
      >
        Forget all
      </Button>
    </div>
  );
}
