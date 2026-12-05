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

const REVOKE_DELAY_MS = 10_000;

/** Has the browser save `blob` as `fileName`, revoking the object URL after a
 *  short delay so Safari/iOS finishes handing the download off asynchronously. */
export function downloadBlob(blob: Blob, fileName: string) {
  const objectUrl = URL.createObjectURL(blob);
  triggerDownload(objectUrl, fileName);
  setTimeout(() => URL.revokeObjectURL(objectUrl), REVOKE_DELAY_MS);
}
