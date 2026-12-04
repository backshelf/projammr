import { hasAudioSignature } from "./media.js";

/**
 * Raster image MIME types that browsers can render inline without executing
 * embedded scripts. Vector and XML-based image formats such as `image/svg+xml`
 * are deliberately excluded.
 */
const SAFE_INLINE_IMAGE_MIMES: ReadonlySet<string> = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "image/avif",
  "image/bmp",
  "image/x-icon",
  "image/vnd.microsoft.icon",
]);

const SAFE_INLINE_AUDIO_MIME = /^audio\/[a-z0-9.+-]+$/;

/**
 * Non-inline, non-scriptable MIME types that may be preserved as metadata when
 * a file carries no binary magic-byte header (for example plain text or JSON).
 * Inline-renderable types (`image/*`, `audio/*`) are never accepted on the
 * client's word alone.
 */
const SAFE_CLAIMED_FALLBACK_MIMES = new Set([
  "text/plain",
  "text/csv",
  "text/markdown",
  "application/json",
  "application/octet-stream",
]);

const MP4_MEDIA_BRANDS = new Set([
  "M4A ",
  "M4B ",
  "M4P ",
  "mp41",
  "mp42",
  "isom",
  "iso2",
  "dash",
  "qt  ",
  "3gp4",
  "3gp5",
]);

const MP4_AUDIO_BRANDS = new Set(["M4A ", "M4B ", "M4P "]);

const UTF8_DECODER = new TextDecoder("utf-8", { fatal: false });

function normalizeMime(raw: string): string {
  return raw.split(";")[0]?.trim().toLowerCase() ?? "";
}

/**
 * Whether `type` is safe to serve inline on the API origin. Only allowlisted
 * raster image types and `audio/*` pass; SVG, HTML, XML and unknown types are
 * always served as `application/octet-stream` attachments.
 */
export function isSafeInlineMime(type: string): boolean {
  const mime = normalizeMime(type);
  return SAFE_INLINE_IMAGE_MIMES.has(mime) || SAFE_INLINE_AUDIO_MIME.test(mime);
}

function bytesAt(
  head: Uint8Array,
  offset: number,
  expected: readonly number[]
): boolean {
  if (head.byteLength < offset + expected.length) return false;
  for (let i = 0; i < expected.length; i++) {
    if (head[offset + i] !== expected[i]) return false;
  }
  return true;
}

function asciiAt(head: Uint8Array, offset: number, length: number): string {
  if (head.byteLength < offset + length) return "";
  return String.fromCharCode(...head.subarray(offset, offset + length));
}

function sniffIsoBmff(
  head: Uint8Array,
  claimed: string,
  lowerName: string
): string | null {
  if (head.byteLength < 12 || asciiAt(head, 4, 4) !== "ftyp") return null;

  const declaredSize =
    ((head[0]! << 24) | (head[1]! << 16) | (head[2]! << 8) | head[3]!) >>> 0;
  const end = Math.min(
    head.byteLength,
    declaredSize >= 12 ? Math.min(declaredSize, 64) : 64
  );

  const majorBrand = asciiAt(head, 8, 4);
  const brands = [majorBrand];
  for (let offset = 16; offset + 4 <= end; offset += 4) {
    brands.push(asciiAt(head, offset, 4));
  }

  if (brands.includes("avif") || brands.includes("avis")) {
    return "image/avif";
  }
  if (MP4_AUDIO_BRANDS.has(majorBrand)) {
    return "audio/mp4";
  }
  if (brands.some((brand) => MP4_MEDIA_BRANDS.has(brand))) {
    if (
      lowerName.endsWith(".m4a") ||
      claimed === "audio/mp4" ||
      claimed === "audio/x-m4a"
    ) {
      return "audio/mp4";
    }
    if (lowerName.endsWith(".mp4") || claimed === "video/mp4") {
      return "video/mp4";
    }
  }
  return null;
}

function sniffMarkup(head: Uint8Array): string | null {
  if (head.byteLength === 0) return null;

  const start = bytesAt(head, 0, [0xef, 0xbb, 0xbf]) ? 3 : 0;
  let text = UTF8_DECODER.decode(head.subarray(start)).trimStart();
  if (!text.startsWith("<")) return null;

  let sawXmlDeclaration = false;
  for (;;) {
    if (text.startsWith("<!--")) {
      const close = text.indexOf("-->", 4);
      if (close === -1) break;
      text = text.slice(close + 3).trimStart();
      continue;
    }
    if (/^<\?xml\b/i.test(text)) {
      sawXmlDeclaration = true;
      const close = text.indexOf("?>", 5);
      if (close === -1) return "application/xml";
      text = text.slice(close + 2).trimStart();
      continue;
    }
    if (/^<\?[a-z]/i.test(text)) {
      const close = text.indexOf("?>", 2);
      if (close === -1) break;
      text = text.slice(close + 2).trimStart();
      continue;
    }
    break;
  }

  if (/^<svg(?=[\s/>]|$)/i.test(text) || /^<!doctype\s+svg\b/i.test(text)) {
    return "image/svg+xml";
  }
  if (
    /^<!doctype\s+html\b/i.test(text) ||
    /^<(?:html|head|body|script|iframe|object|embed|style|link)(?=[\s/>]|$)/i.test(
      text
    )
  ) {
    return "text/html";
  }
  if (sawXmlDeclaration) {
    if (/<svg(?=[\s/>]|$)/i.test(text)) return "image/svg+xml";
    return "application/xml";
  }
  if (/^<!doctype\b/i.test(text) && /<svg(?=[\s/>]|$)/i.test(text)) {
    return "image/svg+xml";
  }
  return null;
}

/**
 * Determines the authoritative MIME type of an uploaded asset from its leading
 * bytes rather than trusting the multipart `Content-Type` header.
 *
 * Magic-byte signatures identify raster images, audio containers/frames, and
 * common binary attachments; leading markup identifies SVG, HTML and XML so a
 * spoofed `image/png` header cannot smuggle scriptable content into the inline
 * serving allowlist. Unrecognized payloads fall back to a narrow set of
 * non-inline claimed types or `application/octet-stream`.
 */
export function sniffAssetMime(
  head: Uint8Array,
  claimedType: string,
  filename: string
): string {
  const claimed = normalizeMime(claimedType);
  const lowerName = filename.toLowerCase();

  // Raster images
  if (bytesAt(head, 0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return "image/png";
  }
  if (bytesAt(head, 0, [0xff, 0xd8, 0xff])) {
    return "image/jpeg";
  }
  const gif = asciiAt(head, 0, 6);
  if (gif === "GIF87a" || gif === "GIF89a") {
    return "image/gif";
  }
  const riff = asciiAt(head, 0, 4);
  if (riff === "RIFF" && asciiAt(head, 8, 4) === "WEBP") {
    return "image/webp";
  }
  if (
    bytesAt(head, 0, [0x42, 0x4d]) &&
    head.byteLength >= 14 &&
    head[6] === 0 &&
    head[7] === 0 &&
    head[8] === 0 &&
    head[9] === 0
  ) {
    return "image/bmp";
  }
  if (
    bytesAt(head, 0, [0x00, 0x00, 0x01, 0x00]) &&
    head.byteLength >= 6 &&
    (head[4]! | (head[5]! << 8)) > 0
  ) {
    return "image/x-icon";
  }

  // Audio containers and frames
  if (
    (riff === "RIFF" || riff === "RF64" || riff === "BW64") &&
    asciiAt(head, 8, 4) === "WAVE"
  ) {
    return "audio/wav";
  }
  if (riff === "FORM") {
    const formType = asciiAt(head, 8, 4);
    if (formType === "AIFF" || formType === "AIFC") {
      return "audio/aiff";
    }
  }
  if (riff === "fLaC") return "audio/flac";
  if (riff === "OggS") return "audio/ogg";

  const isoBmff = sniffIsoBmff(head, claimed, lowerName);
  if (isoBmff) return isoBmff;

  if (asciiAt(head, 0, 3) === "ID3") {
    if (lowerName.endsWith(".aac") || claimed === "audio/aac") {
      return "audio/aac";
    }
    if (lowerName.endsWith(".flac") || claimed === "audio/flac") {
      return "audio/flac";
    }
    return "audio/mpeg";
  }
  if (
    head.byteLength >= 4 &&
    head[0] === 0xff &&
    ((head[1] ?? 0) & 0xe0) === 0xe0 &&
    hasAudioSignature(head)
  ) {
    const layerBits = ((head[1] ?? 0) >> 1) & 0b11;
    return layerBits === 0 ? "audio/aac" : "audio/mpeg";
  }

  // Common non-inline binary attachments
  if (asciiAt(head, 0, 5) === "%PDF-") return "application/pdf";
  if (
    bytesAt(head, 0, [0x50, 0x4b, 0x03, 0x04]) ||
    bytesAt(head, 0, [0x50, 0x4b, 0x05, 0x06]) ||
    bytesAt(head, 0, [0x50, 0x4b, 0x07, 0x08])
  ) {
    return "application/zip";
  }
  if (bytesAt(head, 0, [0x1f, 0x8b])) return "application/gzip";
  if (riff === "MThd") return "audio/midi";

  // Scriptable markup (SVG, HTML, XML)
  const markup = sniffMarkup(head);
  if (markup) return markup;

  if (SAFE_CLAIMED_FALLBACK_MIMES.has(claimed)) {
    return claimed;
  }
  return "application/octet-stream";
}
