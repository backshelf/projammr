/**
 * Pure TypeScript barcode encoders for UPC-A (12 digits), EAN-13 (13 digits),
 * and Code-128B (printable ASCII — ISRCs and deterministic catalogue/set IDs).
 *
 * Contiguous `1` modules are merged into runs so SVG renderers draw crisp,
 * seam-free bars with `shape-rendering: crispEdges`.
 */

export type BarcodeSymbology = "UPC-A" | "EAN-13" | "CODE-128";

export interface BarcodeRun {
  /** Module offset from the left edge (0-indexed). */
  readonly start: number;
  /** Width of the contiguous bar in modules. */
  readonly len: number;
  /** Guard bars extend to full height in UPC-A / EAN-13. */
  readonly isGuard: boolean;
}

export interface EncodedBarcode {
  readonly symbology: BarcodeSymbology;
  /** Canonical encoded string (digits for UPC/EAN, ASCII for Code-128). */
  readonly value: string;
  /** Human-readable formatted label for quiet digits under the bars. */
  readonly display: string;
  /** Total module width of the symbol (excluding quiet zones). */
  readonly totalModules: number;
  /** Merged contiguous dark bar runs. */
  readonly runs: readonly BarcodeRun[];
}

// ISO/IEC 15420 (EAN/UPC) digit tables
const L_CODE = [
  "0001101",
  "0011001",
  "0010011",
  "0111101",
  "0100011",
  "0110001",
  "0101111",
  "0111011",
  "0110111",
  "0001011",
] as const;

const G_CODE = [
  "0100111",
  "0110011",
  "0011011",
  "0100001",
  "0011101",
  "0111001",
  "0000101",
  "0010001",
  "0001001",
  "0010111",
] as const;

const R_CODE = [
  "1110010",
  "1100110",
  "1101100",
  "1000010",
  "1011100",
  "1001110",
  "1010000",
  "1000100",
  "1001000",
  "1110100",
] as const;

const EAN13_PARITY = [
  "LLLLLL",
  "LLGLGG",
  "LLGGLG",
  "LLGGGL",
  "LGLLGG",
  "LGGLLG",
  "LGGGLL",
  "LGLGLG",
  "LGLGGL",
  "LGGLGL",
] as const;

// ISO/IEC 15417 Code-128 patterns (values 0..105, 11 modules each) + stop (106, 13 modules)
const CODE128_PATTERNS = [
  "11011001100",
  "11001101100",
  "11001100110",
  "10010011000",
  "10010001100",
  "10001001100",
  "10011001000",
  "10011000100",
  "10001100100",
  "11001001000",
  "11001000100",
  "11000100100",
  "10110011100",
  "10011011100",
  "10011001110",
  "10111001100",
  "10011101100",
  "10011100110",
  "11001110010",
  "11001011100",
  "11001001110",
  "11011100100",
  "11001110100",
  "11101101110",
  "11101001100",
  "11100101100",
  "11100100110",
  "11101100100",
  "11100110100",
  "11100110010",
  "11011011000",
  "11011000110",
  "11000110110",
  "10100011000",
  "10001011000",
  "10001000110",
  "10110001000",
  "10001101000",
  "10001100010",
  "11010001000",
  "11000101000",
  "11000100010",
  "10110111000",
  "10110001110",
  "10001101110",
  "10111011000",
  "10111000110",
  "10001110110",
  "11101110110",
  "11010001110",
  "11000101110",
  "11011101000",
  "11011100010",
  "11011101110",
  "11101011000",
  "11101000110",
  "11100010110",
  "11101101000",
  "11101100010",
  "11100011010",
  "11101111010",
  "11001000010",
  "11110001010",
  "10100110000",
  "10100001100",
  "10010110000",
  "10010000110",
  "10000101100",
  "10000100110",
  "10110010000",
  "10110000100",
  "10011010000",
  "10011000010",
  "10000110100",
  "10000110010",
  "11000010010",
  "11001010000",
  "11110111010",
  "11000010100",
  "10001111010",
  "10100111100",
  "10010111100",
  "10010011110",
  "10111100100",
  "10011110100",
  "10011110010",
  "11110100100",
  "11110010100",
  "11110010010",
  "11011011110",
  "11011110110",
  "11110110110",
  "10101111000",
  "10100011110",
  "10001011110",
  "10111101000",
  "10111100010",
  "11110101000",
  "11110100010",
  "10111011110",
  "10111101110",
  "11101011110",
  "11110101110",
  "11010000100",
  "11010010000",
  "11010011100",
] as const;

const CODE128_START_B = 104;
const CODE128_STOP = "1100011101011";

/** Computes the standard GS1 modulo-10 check digit for UPC-A (11 digits) or EAN-13 (12 digits). */
export function gs1CheckDigit(bodyDigits: string): number {
  let sum = 0;
  // Starting from the rightmost body digit, weights alternate 3, 1, 3, 1…
  for (let i = bodyDigits.length - 1, pos = 0; i >= 0; i--, pos++) {
    const d = Number(bodyDigits[i]);
    sum += d * (pos % 2 === 0 ? 3 : 1);
  }
  return (10 - (sum % 10)) % 10;
}

export function isValidUpcA(raw: string): boolean {
  const digits = raw.replace(/[\s-]/g, "");
  if (!/^\d{12}$/.test(digits)) return false;
  return gs1CheckDigit(digits.slice(0, 11)) === Number(digits[11]);
}

export function isValidEan13(raw: string): boolean {
  const digits = raw.replace(/[\s-]/g, "");
  if (!/^\d{13}$/.test(digits)) return false;
  return gs1CheckDigit(digits.slice(0, 12)) === Number(digits[12]);
}

function mergeRuns(
  bits: string,
  guardPredicate: (start: number, end: number) => boolean
): BarcodeRun[] {
  const runs: BarcodeRun[] = [];
  let i = 0;
  while (i < bits.length) {
    if (bits[i] === "1") {
      const start = i;
      while (i < bits.length && bits[i] === "1") i++;
      runs.push({
        start,
        len: i - start,
        isGuard: guardPredicate(start, i),
      });
    } else {
      i++;
    }
  }
  return runs;
}

/** Encodes a 12-digit UPC-A (or 11 digits + computed check digit). */
export function encodeUpcA(raw: string): EncodedBarcode {
  const stripped = raw.replace(/[\s-]/g, "");
  if (!/^\d{11,12}$/.test(stripped)) {
    throw new Error(`Invalid UPC-A input: "${raw}"`);
  }
  const digits =
    stripped.length === 11 ? `${stripped}${gs1CheckDigit(stripped)}` : stripped;

  let bits = "101";
  for (let i = 0; i < 6; i++) bits += L_CODE[Number(digits[i])]!;
  bits += "01010";
  for (let i = 6; i < 12; i++) bits += R_CODE[Number(digits[i])]!;
  bits += "101";

  const runs = mergeRuns(
    bits,
    (start) => start < 3 || (start >= 45 && start < 50) || start >= 92
  );

  return {
    symbology: "UPC-A",
    value: digits,
    display: `${digits[0]} ${digits.slice(1, 6)} ${digits.slice(6, 11)} ${digits[11]}`,
    totalModules: bits.length,
    runs,
  };
}

/** Encodes a 13-digit EAN-13 (or 12 digits + computed check digit). */
export function encodeEan13(raw: string): EncodedBarcode {
  const stripped = raw.replace(/[\s-]/g, "");
  if (!/^\d{12,13}$/.test(stripped)) {
    throw new Error(`Invalid EAN-13 input: "${raw}"`);
  }
  const digits =
    stripped.length === 12 ? `${stripped}${gs1CheckDigit(stripped)}` : stripped;

  const parity = EAN13_PARITY[Number(digits[0])]!;
  let bits = "101";
  for (let i = 1; i <= 6; i++) {
    const d = Number(digits[i]);
    bits += parity[i - 1] === "G" ? G_CODE[d]! : L_CODE[d]!;
  }
  bits += "01010";
  for (let i = 7; i <= 12; i++) {
    bits += R_CODE[Number(digits[i])]!;
  }
  bits += "101";

  const runs = mergeRuns(
    bits,
    (start) => start < 3 || (start >= 45 && start < 50) || start >= 92
  );

  return {
    symbology: "EAN-13",
    value: digits,
    display: `${digits[0]} ${digits.slice(1, 7)} ${digits.slice(7, 13)}`,
    totalModules: bits.length,
    runs,
  };
}

/** Encodes printable ASCII (`0x20..0x7E`) using ISO/IEC 15417 Code-128B. */
export function encodeCode128(raw: string): EncodedBarcode {
  const cleaned = raw
    .trim()
    .replace(/[^\x20-\x7e]/g, "")
    .slice(0, 24);
  const value = cleaned.length > 0 ? cleaned : "PROJAMMR";

  let checksum = CODE128_START_B;
  let bits: string = CODE128_PATTERNS[CODE128_START_B]!;

  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i) - 32;
    checksum += code * (i + 1);
    bits += CODE128_PATTERNS[code]!;
  }

  const checkCode = checksum % 103;
  bits += CODE128_PATTERNS[checkCode]!;
  bits += CODE128_STOP;

  const total = bits.length;
  // Emphasise start & stop guard bars slightly so Code-128 reads with the same
  // vinyl-sleeve edge-cut rhythm as UPC-A/EAN-13.
  const runs = mergeRuns(bits, (start) => start < 11 || start >= total - 13);

  return {
    symbology: "CODE-128",
    value,
    display: value,
    totalModules: total,
    runs,
  };
}

/**
 * Encodes an entity's barcode with real-data-first symbology selection:
 * - Valid 12-digit UPC-A -> UPC-A
 * - Valid 13-digit EAN-13 -> EAN-13
 * - Anything else (ISRC, catalogue code, deterministic entity ID) -> Code-128B
 */
export function encodeBarcode(raw: string): EncodedBarcode {
  const stripped = raw.replace(/[\s-]/g, "");
  if (isValidUpcA(stripped)) return encodeUpcA(stripped);
  if (isValidEan13(stripped)) return encodeEan13(stripped);
  return encodeCode128(raw);
}
