/**
 * Comma-separated text a spreadsheet opens as it was meant: the web client
 * writes a table's rows with it and the server a project export's.
 */

type CsvValue = string | number | boolean | null | undefined;

const NEEDS_QUOTING = /[",\r\n]/;
const PLAIN_NUMBER = /^[-+]?\d+(\.\d+)?$/;
/** What a spreadsheet reads as the start of a formula. */
const FORMULA_START = /^[=+\-@\t\r]/;

function csvField(value: CsvValue): string {
  if (value == null) return "";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  const raw = String(value);
  // Text anyone on the project can type must not run as a formula in the
  // spreadsheet of whoever opens the file; a leading apostrophe makes it text.
  const text =
    FORMULA_START.test(raw) && !PLAIN_NUMBER.test(raw) ? `'${raw}` : raw;
  return NEEDS_QUOTING.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/** Marks the file as UTF-8, without which Excel misreads accented names. */
const BYTE_ORDER_MARK = "\uFEFF";

/** A CSV file's text: the headings, then one line per row. */
export function csvFile(
  headings: readonly string[],
  rows: readonly (readonly CsvValue[])[]
): string {
  return (
    BYTE_ORDER_MARK +
    [headings, ...rows]
      .map((row) => `${row.map(csvField).join(",")}\r\n`)
      .join("")
  );
}
