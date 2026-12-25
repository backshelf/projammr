"use client";

import { formatPrefsFrom } from "@/lib/policies/from-settings";
import { useSettingsDerived } from "@/lib/settings/provider";
import type { SettingsValues } from "@workspace/settings";
import { FormatProvider } from "@workspace/ui/components/format-provider";
import type { FormatPrefs } from "@workspace/ui/lib/formatters";
import { useCallback, type ReactNode } from "react";

/**
 * `FormatProvider` in the viewer's format settings: `prefs`, `zone`,
 * `browserLocale` and `renderedAt` are the server's (`viewerFormat()`), and a format setting written since moves every
 * formatted value with it.
 */
export function SettingsFormatProvider({
  prefs,
  zone,
  browserLocale,
  renderedAt,
  children,
}: {
  prefs: FormatPrefs;
  zone: string;
  browserLocale: string;
  renderedAt: number;
  children: ReactNode;
}) {
  const derive = useCallback(
    (values: SettingsValues) => formatPrefsFrom(values, browserLocale),
    [browserLocale]
  );
  return (
    <FormatProvider
      prefs={useSettingsDerived(prefs, derive)}
      zone={zone}
      renderedAt={renderedAt}
    >
      {children}
    </FormatProvider>
  );
}
