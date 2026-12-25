/**
 * A plugin's maker and format on one line: "Xfer Records · VST3". A maker that
 * is all digits is an id some hosts write in place of the name, so it is left
 * out. Empty when neither is known.
 */
export function pluginMeta({
  manufacturer,
  host,
}: {
  manufacturer?: string | null;
  host?: string | null;
}): string {
  const maker =
    manufacturer && !/^\d+$/.test(manufacturer.trim()) ? manufacturer : null;
  return [maker, host?.toUpperCase()].filter(Boolean).join(" · ");
}
