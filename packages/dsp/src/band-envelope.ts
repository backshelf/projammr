/**
 * Compact 5-band frequency envelope (`sub`, `low-mid`, `mid`, `high-mid`,
 * `treble`) sampled every 50 ms (20 Hz) over −90..0 dBFS quantised to `0..255`.
 *
 * Stored as base64 in Postgres (`track_audios.band_envelope`) so a 4-minute
 * track stays ~32 KB (~12 KB gzipped) and decodes in one linear pass into a
 * `Uint8Array` on the client, letting touch devices drive `LavaField` and
 * `MastheadDither` without routing `<audio>` through Web Audio.
 */

export const BAND_ENVELOPE_BANDS = 5;
export const BAND_ENVELOPE_HOP_MS = 50;

export type BandEnvelope = {
  /** Frame step in milliseconds (50 ms = 20 Hz). */
  hopMs: number;
  /** Number of bands per frame (5: sub, low-mid, mid, high-mid, treble). */
  bands: number;
  /** Base64-encoded packed `Uint8Array` (`frames * bands` bytes, 0..255). */
  data: string;
};

export type DecodedBandEnvelope = {
  hopMs: number;
  bands: number;
  frames: number;
  bytes: Uint8Array;
};

/** Encodes packed envelope bytes into the wire/DB JSON representation. */
export function encodeBandEnvelope(
  bytes: Uint8Array,
  hopMs = BAND_ENVELOPE_HOP_MS,
  bands = BAND_ENVELOPE_BANDS
): BandEnvelope {
  let data: string;
  if (typeof Buffer !== "undefined") {
    data = Buffer.from(
      bytes.buffer,
      bytes.byteOffset,
      bytes.byteLength
    ).toString("base64");
  } else {
    let binary = "";
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode(
        ...bytes.subarray(i, Math.min(i + chunk, bytes.length))
      );
    }
    data = btoa(binary);
  }
  return { hopMs, bands, data };
}

const STRICT_BASE64_RE =
  /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

/** Decodes a wire `BandEnvelope` into a flat `Uint8Array`, or `null` if invalid/empty. */
export function decodeBandEnvelope(
  envelope: BandEnvelope | null | undefined
): DecodedBandEnvelope | null {
  if (
    !envelope ||
    typeof envelope.data !== "string" ||
    !envelope.data ||
    !Number.isFinite(envelope.hopMs) ||
    envelope.hopMs <= 0 ||
    !Number.isInteger(envelope.bands) ||
    envelope.bands <= 0
  ) {
    return null;
  }

  // Validate base64 syntax strictly before decoding so Node/Bun's lenient
  // `Buffer.from(..., "base64")` matches browser `atob()`.
  const normalized = envelope.data.replace(/[\t\n\f\r ]+/g, "");
  if (normalized.length === 0 || !STRICT_BASE64_RE.test(normalized)) {
    return null;
  }

  let bytes: Uint8Array;
  try {
    if (typeof Buffer !== "undefined") {
      bytes = new Uint8Array(Buffer.from(normalized, "base64"));
    } else {
      const binary = atob(normalized);
      bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
      }
    }
  } catch {
    return null;
  }

  const frames = Math.floor(bytes.length / envelope.bands);
  if (frames === 0) return null;
  return { hopMs: envelope.hopMs, bands: envelope.bands, frames, bytes };
}

/**
 * Linearly interpolates band levels (`0..1`) at playback time `seconds` into
 * `out` (`out.length >= decoded.bands`). Returns `false` when `decoded` is
 * empty or `seconds` is non-finite.
 */
export function sampleBandEnvelope(
  decoded: DecodedBandEnvelope,
  seconds: number,
  out: Float32Array
): boolean {
  if (decoded.frames === 0 || !Number.isFinite(seconds)) return false;
  const pos = Math.max(0, (seconds * 1000) / decoded.hopMs);
  const maxIndex = decoded.frames - 1;
  const i0 = Math.min(Math.floor(pos), maxIndex);
  const i1 = Math.min(i0 + 1, maxIndex);
  const t = i0 === i1 ? 0 : pos - i0;
  const { bands, bytes } = decoded;
  const count = Math.min(bands, out.length);
  const base0 = i0 * bands;
  const base1 = i1 * bands;

  for (let b = 0; b < count; b++) {
    const a = bytes[base0 + b] ?? 0;
    const c = bytes[base1 + b] ?? 0;
    out[b] = (a + (c - a) * t) / 255;
  }
  return true;
}

/**
 * Collapses the 5-band envelope (`[sub, lowMid, mid, highMid, treble]`) into
 * the 3 musical bands (`bass`, `mid`, `high`) expected by `MastheadDither`.
 */
export function bandEnvelopeToDitherBands(levels: ArrayLike<number>): {
  bass: number;
  mid: number;
  high: number;
} {
  const sub = levels[0] ?? 0;
  const lowMid = levels[1] ?? 0;
  const mid = levels[2] ?? 0;
  const highMid = levels[3] ?? 0;
  const treble = levels[4] ?? 0;
  return {
    bass: sub * 0.65 + lowMid * 0.35,
    mid: lowMid * 0.25 + mid * 0.75,
    high: highMid * 0.55 + treble * 0.45,
  };
}
