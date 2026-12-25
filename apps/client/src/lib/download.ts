"use client";

/** Has the browser save what `url` points at as `fileName`. */
function triggerDownload(url: string, fileName: string) {
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

const twoDigits = (n: number) => String(n).padStart(2, "0");

/** A file name ending in the day it was made, in the reader's own calendar. */
export const datedFileName = (stem: string, extension: string, date: Date) =>
  `${stem}-${date.getFullYear()}-${twoDigits(date.getMonth() + 1)}-${twoDigits(date.getDate())}.${extension}`;

const REVOKE_DELAY_MS = 10_000;

/** Has the browser save `blob` as `fileName`, revoking the object URL after a
 *  short delay so Safari/iOS finishes handing the download off asynchronously. */
export function downloadBlob(blob: Blob, fileName: string) {
  const objectUrl = URL.createObjectURL(blob);
  triggerDownload(objectUrl, fileName);
  setTimeout(() => URL.revokeObjectURL(objectUrl), REVOKE_DELAY_MS);
}

/** Replaces path separators and ASCII control characters with `_`. */
function sanitizeFileName(raw: string): string {
  let out = "";
  for (const ch of raw) {
    const code = ch.charCodeAt(0);
    out += ch === "/" || ch === "\\" || code < 0x20 ? "_" : ch;
  }
  return out.trim();
}

/**
 * Extracts a safe filename from a `Content-Disposition` header, preferring
 * RFC 6266 `filename*` over `filename`. Returns `null` when absent or empty.
 */
export function filenameFromContentDisposition(
  header: string | null
): string | null {
  if (!header) return null;

  const starMatch = /filename\*\s*=\s*(?:UTF-8''|utf-8'')([^;\r\n]+)/i.exec(
    header
  );
  if (starMatch?.[1]) {
    try {
      const decoded = decodeURIComponent(
        starMatch[1].trim().replace(/^"|"$/g, "")
      );
      const cleaned = sanitizeFileName(decoded);
      if (cleaned) return cleaned;
    } catch {
      // Fall through to plain `filename=` when percent-encoding is malformed.
    }
  }

  const plainMatch = /filename\s*=\s*(?:"([^"\r\n]*)"|([^;\r\n]+))/i.exec(
    header
  );
  const raw = (plainMatch?.[1] ?? plainMatch?.[2] ?? "").trim();
  const cleaned = sanitizeFileName(raw);
  return cleaned || null;
}

/**
 * Fetches an authenticated API download endpoint and saves the response as a
 * file. Non-2xx responses (such as 409 when a save's content is not stored or
 * 500 on rebuild failure) throw with the server's `error` message instead of
 * letting `<a download>` save an error payload as `set.txt` / `archive.txt`.
 */
export async function downloadFromApi(
  url: string,
  fallbackFileName: string
): Promise<void> {
  const res = await fetch(url, { credentials: "include" });
  if (!res.ok) {
    let message = `Download failed (${res.status})`;
    try {
      const body = (await res.json()) as { error?: unknown };
      if (typeof body?.error === "string" && body.error.trim()) {
        message = body.error;
      }
    } catch {
      // Non-JSON error response; keep status-based message.
    }
    throw new Error(message);
  }

  const fileName =
    filenameFromContentDisposition(res.headers.get("content-disposition")) ??
    fallbackFileName;
  downloadBlob(await res.blob(), fileName);
}
