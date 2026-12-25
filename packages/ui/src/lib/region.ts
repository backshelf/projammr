import type { FormatPrefs } from "@workspace/ui/lib/formatters";

/*
 * Where a week starts on a Sunday or a Saturday; everywhere else it starts on
 * a Monday. From Unicode CLDR's `weekData`
 * (https://github.com/unicode-org/cldr/blob/main/common/supplemental/supplementalData.xml),
 * held here because `Intl.Locale`'s week information is not in every browser.
 */
const SUNDAY = new Set(
  (
    "AG AS BD BR BS BT BW BZ CA CO DM DO ET GT GU HK HN ID IL IN IS JM JP KE " +
    "KH KR LA MH MM MO MT MX MZ NI NP PA PE PH PK PR PT PY SA SG SV TH TT TW " +
    "UM US VE VI WS YE ZA ZW"
  ).split(" ")
);
const SATURDAY = new Set(
  "AF BH DJ DZ EG IQ IR JO KW LY OM QA SD SY".split(" ")
);

/** The clock and the first day of the week as a locale's region keeps them. */
export function regionDefaults(
  locale: string
): Pick<FormatPrefs, "clock" | "weekStart"> {
  const region = new Intl.Locale(locale).maximize().region ?? "";
  const { hourCycle } = new Intl.DateTimeFormat(locale, {
    hour: "numeric",
  }).resolvedOptions();
  return {
    clock: hourCycle === "h12" || hourCycle === "h11" ? "12h" : "24h",
    weekStart: SUNDAY.has(region) ? 0 : SATURDAY.has(region) ? 6 : 1,
  };
}
