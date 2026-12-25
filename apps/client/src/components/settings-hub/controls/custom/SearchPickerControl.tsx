"use client";

import { ChevronsUpDown } from "@backshelf/icons";
import {
  ResponsivePicker,
  type ResponsivePickerOption,
} from "@workspace/ui/components/responsive-picker";
import { SELECT_TRIGGER } from "@workspace/ui/lib/menu";
import { cn } from "@workspace/ui/lib/utils";
import { useState } from "react";
import { describedByOf, labelIdOf } from "../types";

/** What `auto` reads as: whatever the browser the page is open in uses. */
export const MATCH_BROWSER = "Match the browser";

/**
 * One value from a list too long for a menu: closed it looks like a select,
 * open it is a searchable list, in a sheet on a phone. `options` runs when
 * the list opens, since writing out a few hundred choices is work the closed
 * control never needs.
 */
export function SearchPickerControl({
  id,
  value,
  shown,
  title,
  searchPlaceholder,
  emptyLabel,
  options,
  onChange,
  disabled,
}: {
  id: string;
  value: string;
  /** The value as the closed control writes it. */
  shown: string;
  title: string;
  searchPlaceholder: string;
  emptyLabel: string;
  options: () => readonly ResponsivePickerOption[];
  onChange: (value: string) => void;
  disabled: boolean;
}) {
  const [listed, setListed] = useState<readonly ResponsivePickerOption[]>([]);
  return (
    <ResponsivePicker
      title={title}
      options={listed}
      value={value}
      onSelect={onChange}
      onOpenChange={(open) => {
        if (open) setListed(options());
      }}
      searchable
      searchPlaceholder={searchPlaceholder}
      emptyLabel={emptyLabel}
      align="end"
      desktopClassName="w-80"
      trigger={
        <button
          type="button"
          id={id}
          disabled={disabled}
          aria-labelledby={`${labelIdOf(id)} ${id}`}
          aria-describedby={describedByOf(id)}
          className={cn(SELECT_TRIGGER, "w-56")}
        >
          <span className="truncate">{shown}</span>
          <ChevronsUpDown aria-hidden className="text-muted-foreground" />
        </button>
      }
    />
  );
}
