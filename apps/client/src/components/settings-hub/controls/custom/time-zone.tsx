"use client";

import type { ResponsivePickerOption } from "@workspace/ui/components/responsive-picker";
import { runtimeZone, zoneOffset } from "@workspace/ui/lib/formatters";
import type { CustomSettingControl } from "../types";
import { MATCH_BROWSER, SearchPickerControl } from "./SearchPickerControl";

/** "New York" and "America" from `America/New_York`. */
const placeOf = (zone: string): { city: string; area: string } => {
  const parts = zone.replaceAll("_", " ").split("/");
  const city = parts.pop() ?? zone;
  return { city, area: parts.join(", ") };
};

const zoneOptions = (value: string): ResponsivePickerOption[] => {
  const now = new Date();
  const named = (zone: string) => {
    const { city, area } = placeOf(zone);
    const offset = zoneOffset(zone, now);
    return {
      value: zone,
      label: city,
      searchText: `${city} ${area} ${zone} ${offset}`,
      description: area ? `${area} · ${offset}` : offset,
    };
  };
  const zones = new Set(["UTC", ...Intl.supportedValuesOf("timeZone")]);
  if (value !== "auto") zones.add(value);
  const own = runtimeZone();
  return [
    {
      value: "auto",
      label: MATCH_BROWSER,
      description: `${placeOf(own).city} · ${zoneOffset(own, now)}`,
    },
    ...[...zones].map(named).sort((a, b) => a.label.localeCompare(b.label)),
  ];
};

/** The zone dates and times are shown in, by city, each with how far it is from UTC today. */
export const TimeZoneControl: CustomSettingControl = ({
  value,
  onChange,
  disabled,
  id,
}) => {
  const zone = typeof value === "string" ? value : "auto";
  return (
    <SearchPickerControl
      id={id}
      value={zone}
      shown={zone === "auto" ? MATCH_BROWSER : placeOf(zone).city}
      title="Time zone"
      searchPlaceholder="Search cities"
      emptyLabel="No city by that name. Try the nearest big one."
      options={() => zoneOptions(zone)}
      onChange={onChange}
      disabled={disabled}
    />
  );
};
