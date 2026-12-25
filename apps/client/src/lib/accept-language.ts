/** The locale written in for a request that names none, such as a link preview's. */
export const FALLBACK_LOCALE = "en-GB";

const canonical = (tag: string): string | undefined => {
  try {
    return Intl.getCanonicalLocales(tag)[0];
  } catch {
    return undefined;
  }
};

/**
 * The locale a browser asks for first, from its `Accept-Language` header: the
 * tag with the highest weight, the earlier of two alike.
 */
export function preferredLocale(header: string | null | undefined): string {
  let best: { locale: string; weight: number } | undefined;
  for (const part of (header ?? "").split(",")) {
    const [tag = "", ...params] = part.trim().split(";");
    const quality = params.find((param) => param.trim().startsWith("q="));
    const weight = quality ? Number(quality.trim().slice(2)) : 1;
    const locale = tag === "" || tag === "*" ? undefined : canonical(tag);
    if (locale === undefined || !(weight > (best?.weight ?? 0))) continue;
    best = { locale, weight };
  }
  return best?.locale ?? FALLBACK_LOCALE;
}
