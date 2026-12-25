"use client";

import { LOCALES, localeName } from "@/lib/locales";
import type { ResponsivePickerOption } from "@workspace/ui/components/responsive-picker";
import {
  DEFAULT_FORMAT_PREFS,
  formattersFor,
} from "@workspace/ui/lib/formatters";
import { regionDefaults } from "@workspace/ui/lib/region";
import type { CustomSettingControl } from "../types";
import { MATCH_BROWSER, SearchPickerControl } from "./SearchPickerControl";

/** Now, as `locale` writes a date, a time and a number: what choosing it does. */
const sample = (locale: string): string => {
  const format = formattersFor(
    { ...DEFAULT_FORMAT_PREFS, ...regionDefaults(locale), locale },
    "UTC"
  );
  return `${format.dateTime(new Date())} · ${format.number(1234.5)}`;
};

const localeOptions = (value: string): ResponsivePickerOption[] => {
  const unlisted =
    value !== "auto" && !LOCALES.some(([tag]) => tag === value) ? [value] : [];
  return [
    {
      value: "auto",
      label: MATCH_BROWSER,
      description: sample(navigator.language),
    },
    ...unlisted.map((tag) => ({
      value: tag,
      label: tag,
      description: sample(tag),
    })),
    ...LOCALES.map(([tag, name, english]) => ({
      value: tag,
      label: name,
      searchText: `${name} ${english} ${tag}`,
      description: sample(tag),
    })),
  ];
};

/** The language and region dates and numbers are written in, each choice showing today written that way. */
export const LocaleControl: CustomSettingControl = ({
  value,
  onChange,
  disabled,
  id,
}) => {
  const locale = typeof value === "string" ? value : "auto";
  return (
    <SearchPickerControl
      id={id}
      value={locale}
      shown={locale === "auto" ? MATCH_BROWSER : localeName(locale)}
      title="Language and region"
      searchPlaceholder="Search languages and countries"
      emptyLabel="No language or country by that name."
      options={() => localeOptions(locale)}
      onChange={onChange}
      disabled={disabled}
    />
  );
};
