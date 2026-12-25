import { isValidEan13, isValidUpcA } from "@workspace/ui/lib/barcode";

/*
 * The codes a release is registered under. Projammr stores whatever is typed,
 * so a code still being chased can be kept as a note to self; these say when
 * what is there does not read as the code it claims to be.
 */

export type ReleaseCode = "isrc" | "iswc" | "upc";

const bare = (raw: string) => raw.replace(/[\s.-]/g, "").toUpperCase();

/** An ISWC's last digit: weights 1 to 9 over the work number, plus 1 for "T". */
function iswcCheckDigit(work: string): number {
  const sum = [...work].reduce(
    (total, digit, index) => total + Number(digit) * (index + 1),
    1
  );
  return (10 - (sum % 10)) % 10;
}

const CHECKS: Record<ReleaseCode, (code: string) => string | null> = {
  isrc: (code) =>
    /^[A-Z]{2}[A-Z\d]{3}\d{7}$/.test(code)
      ? null
      : "Not an ISRC yet: they are 12 characters, like US-ABC-12-34567",
  iswc: (code) => {
    if (!/^T\d{10}$/.test(code)) {
      return "Not an ISWC yet: they are a T and 10 digits, like T-034.524.680-1";
    }
    return iswcCheckDigit(code.slice(1, 10)) === Number(code[10])
      ? null
      : "The last digit does not match the rest. Check for a typo";
  },
  upc: (code) => {
    if (!/^\d{12,13}$/.test(code)) {
      return "Not a UPC yet: they are 12 digits, or 13 for an EAN";
    }
    return isValidUpcA(code) || isValidEan13(code)
      ? null
      : "The last digit does not match the rest. Check for a typo";
  },
};

/** What is off about a stored code, or null when it is blank or reads right. */
export function releaseCodeWarning(
  kind: ReleaseCode,
  raw: string | null | undefined
): string | null {
  return raw?.trim() ? CHECKS[kind](bare(raw)) : null;
}

/** Whether a stored code is one a scanner should be offered. */
export const isReleaseCode = (
  kind: ReleaseCode,
  raw: string | null | undefined
): raw is string =>
  Boolean(raw?.trim()) && releaseCodeWarning(kind, raw) === null;
