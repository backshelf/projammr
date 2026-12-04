/**
 * Pure math helpers for the Marathon-inspired cover-sampled glyph-dither
 * lattice (`· / × ◎ □ ■`) and its Web Audio frequency-band envelope tracker.
 * Kept DOM-free so luminance sampling, tier mapping, calm zones, and audio
 * reactivity are deterministically unit-testable.
 */

export const DITHER_GLYPHS = ["·", "/", "×", "◎", "□", "■"] as const;
export type DitherGlyphTier = 0 | 1 | 2 | 3 | 4 | 5;

export const DITHER_SAMPLE_W = 48;
export const DITHER_SAMPLE_H = 24;

/** Live musical energy driving the glyph lattice (`0..1` per band). */
export interface DitherAudioEnergy {
  /** Sub + bass punch (`0..1`): boosts bright cover lobes and glyph scale. */
  bass: number;
  /** Midrange body (`0..1`): drives traveling harmonic ripple across cells. */
  mid: number;
  /** High-frequency air (`0..1`): shimmers perimeter `· /` cells on hats/transients. */
  high: number;
  /** Momentary onset lift (`0..1`): sharp kick/snare hit over the section average. */
  kick: number;
}

export const IDLE_AUDIO_ENERGY: DitherAudioEnergy = {
  bass: 0,
  mid: 0,
  high: 0,
  kick: 0,
};

interface BandTracker {
  fast: number;
  slow: number;
  peak: number;
  env: number;
}

/** Envelope state for the three musical bands (bass, mid, high) + onset kick. */
export interface DitherEnvelopeState {
  bass: BandTracker;
  mid: BandTracker;
  high: BandTracker;
  kick: number;
}

const DB = 1 / 90; // AnalyserNode spans -90..0 dBFS
const PEAK_FLOOR = 24 * DB;
const BASE_RANGE = 18 * DB;
const ACCENT_RANGE = 6 * DB;
const FAST_ATTACK = 0.55;
const FAST_RELEASE = 0.22;
const SLOW_RATE = 0.02;
const PEAK_DECAY = 0.65 * DB;
const DISPLAY_ATTACK = 0.55;
const DISPLAY_RELEASE = 0.16;
const PAUSE_FADE = 0.04;
const REF_FRAME_MS = 1000 / 60;
const MAX_DT_MS = 100;

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

function frameScale(dtMs: number): number {
  if (!Number.isFinite(dtMs) || dtMs <= 0) return 0;
  return Math.min(dtMs, MAX_DT_MS) / REF_FRAME_MS;
}

function stepRate(ratePerFrame: number, scale: number): number {
  return scale <= 0 ? 0 : 1 - Math.pow(1 - ratePerFrame, scale);
}

function createTracker(): BandTracker {
  return { fast: 0, slow: 0, peak: PEAK_FLOOR, env: 0 };
}

export function createDitherEnvelope(): DitherEnvelopeState {
  return {
    bass: createTracker(),
    mid: createTracker(),
    high: createTracker(),
    kick: 0,
  };
}

/** Configures an AnalyserNode to match the 512-point / -90..0 dBFS bands expected by `readAnalyserBands`. */
export function configureDitherAnalyser(analyser: AnalyserNode): void {
  if (analyser.fftSize !== 512) analyser.fftSize = 512;
  analyser.minDecibels = -90;
  analyser.maxDecibels = 0;
  analyser.smoothingTimeConstant = 0.5;
}

/**
 * Averages an `AnalyserNode.getByteFrequencyData()` buffer (512-point FFT,
 * ~86 Hz/bin at 44.1 kHz) into normalized bass, mid, and high levels (`0..1`).
 */
export function readAnalyserBands(data: Uint8Array): {
  bass: number;
  mid: number;
  high: number;
} {
  const mean = (from: number, to: number) => {
    const end = Math.min(to, data.length);
    if (end <= from) return 0;
    let sum = 0;
    for (let i = from; i < end; i++) sum += data[i] ?? 0;
    return sum / ((end - from) * 255);
  };
  return {
    bass: mean(0, 4), // 0–345 Hz (sub + kick + bass)
    mid: mean(4, 30), // 345 Hz–2.6 kHz (vocals, snares, guitars, synths)
    high: mean(30, 140), // 2.6–12 kHz (hats, air, presence)
  };
}

function updateBand(
  tracker: BandTracker,
  raw: number,
  scale: number
): { env: number; accent: number } {
  const level = clamp01(raw);
  const fastK = stepRate(
    level > tracker.fast ? FAST_ATTACK : FAST_RELEASE,
    scale
  );
  tracker.fast += (level - tracker.fast) * fastK;

  const slowK = stepRate(SLOW_RATE, scale);
  tracker.slow += (tracker.fast - tracker.slow) * slowK;

  tracker.peak = Math.max(
    PEAK_FLOOR,
    tracker.peak - PEAK_DECAY * scale,
    tracker.fast
  );

  const section = clamp01(1 - (tracker.peak - tracker.slow) / BASE_RANGE);
  const accent = clamp01((tracker.fast - tracker.slow) / ACCENT_RANGE);
  const target = clamp01(section * 0.48 + accent * 0.52);

  const dispK = stepRate(
    target > tracker.env ? DISPLAY_ATTACK : DISPLAY_RELEASE,
    scale
  );
  tracker.env += (target - tracker.env) * dispK;
  return { env: tracker.env, accent };
}

/** Steps the 3-band envelope from one FFT snapshot and returns display energy. */
export function stepDitherEnvelope(
  state: DitherEnvelopeState,
  raw: { bass: number; mid: number; high: number },
  dtMs: number
): DitherAudioEnergy {
  const scale = frameScale(dtMs);
  const bassRes = updateBand(state.bass, raw.bass, scale);
  const midRes = updateBand(state.mid, raw.mid, scale);
  const highRes = updateBand(state.high, raw.high, scale);

  const kickTarget = clamp01(bassRes.accent * 0.75 + midRes.accent * 0.25);
  const kickK = stepRate(kickTarget > state.kick ? 0.65 : 0.14, scale);
  state.kick += (kickTarget - state.kick) * kickK;

  return {
    bass: bassRes.env,
    mid: midRes.env,
    high: highRes.env,
    kick: state.kick,
  };
}

/**
 * Eases all bands back toward resting stillness when paused. Returns `settled`
 * once every band has decayed below the perceptual threshold so the caller can
 * halt its animation loop.
 */
export function fadeDitherEnvelope(
  state: DitherEnvelopeState,
  dtMs: number
): { energy: DitherAudioEnergy; settled: boolean } {
  const scale = frameScale(dtMs);
  const k = stepRate(PAUSE_FADE, scale);
  for (const tracker of [state.bass, state.mid, state.high]) {
    tracker.fast *= 1 - k;
    tracker.slow *= 1 - k;
    tracker.env *= 1 - k;
    tracker.peak = Math.max(PEAK_FLOOR, tracker.peak - PEAK_DECAY * scale);
  }
  state.kick *= 1 - k;

  const maxEnv = Math.max(
    state.bass.env,
    state.mid.env,
    state.high.env,
    state.kick
  );
  if (maxEnv < 0.008) {
    state.bass.env = 0;
    state.mid.env = 0;
    state.high.env = 0;
    state.kick = 0;
    return { energy: IDLE_AUDIO_ENERGY, settled: true };
  }

  return {
    energy: {
      bass: state.bass.env,
      mid: state.mid.env,
      high: state.high.env,
      kick: state.kick,
    },
    settled: false,
  };
}

function deterministicHash(x: number, y: number): number {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return n - Math.floor(n);
}

/**
 * Downsamples an RGBA pixel buffer (from a small offscreen canvas) into a
 * normalized luminance + contrast-energy grid in `[0, 1]`. Highlights and
 * strong local luminance gradients produce higher energy so real cover art
 * geometry drives the glyph clusters.
 */
export function sampleLuminanceGrid(
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): Float32Array {
  const count = width * height;
  const lum = new Float32Array(count);
  let min = 1;
  let max = 0;

  for (let i = 0; i < count; i++) {
    const o = i * 4;
    const r = (rgba[o] ?? 0) / 255;
    const g = (rgba[o + 1] ?? 0) / 255;
    const b = (rgba[o + 2] ?? 0) / 255;
    const a = (rgba[o + 3] ?? 255) / 255;
    // Rec. 709 perceived luminance, weighted by alpha
    const y = (0.2126 * r + 0.7152 * g + 0.0722 * b) * a;
    lum[i] = y;
    if (y < min) min = y;
    if (y > max) max = y;
  }

  // Gently stretch dynamic range so low-key dark covers still yield readable glyph structure
  const span = Math.max(0.18, max - min);
  const out = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    out[i] = Math.min(1, Math.max(0, ((lum[i] ?? 0) - min) / span));
  }
  return out;
}

/**
 * Procedural organic energy lobes used when no cover image is present or when
 * cover decoding is unavailable.
 */
export function proceduralField(
  nx: number,
  ny: number,
  col: number,
  row: number,
  phase = 0
): number {
  const dx1 = (nx - 0.74) * 1.15;
  const dy1 = (ny - 0.24) * 1.45;
  const lobe1 = Math.exp(-(dx1 * dx1 + dy1 * dy1) * 3.4);

  const dx2 = (nx - 0.38) * 1.3;
  const dy2 = (ny - 0.14) * 1.9;
  const lobe2 = Math.exp(-(dx2 * dx2 + dy2 * dy2) * 5.2) * 0.7;

  const wave =
    Math.sin(nx * 9.5 + phase) * Math.cos(ny * 7.5 - phase * 0.7) * 0.12;
  const jitter = (deterministicHash(col, row) - 0.5) * 0.22;

  return Math.max(0, lobe1 + lobe2 + wave + jitter);
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/**
 * Computes the final shaped dither value for one lattice cell at normalized
 * `(nx, ny)` in `[0, 1]`, combining either a sampled cover grid or the
 * procedural fallback with:
 * - smooth organic calm zones (top breadcrumbs, bottom-left title/sleeve,
 *   barcode digits, and lower waveform/spectrogram axis in masthead mode;
 *   gentle center-stage calm in full-bleed player mode) with zero hard edges,
 * - live audio modulation (bass/kick punch, mid harmonic wave, high shimmer),
 * - vertical dissolve into `--paper` toward the masthead bottom seam,
 * - subtle density scaling for `data-dither="subtle"`.
 */
export function evaluateDitherCell(options: {
  nx: number;
  ny: number;
  col: number;
  row: number;
  phase: number;
  subtle: boolean;
  fullBleed?: boolean;
  audio?: DitherAudioEnergy;
  grid: Float32Array | null;
  gridWidth: number;
  gridHeight: number;
}): number {
  const {
    nx,
    ny,
    col,
    row,
    phase,
    subtle,
    fullBleed = false,
    audio = IDLE_AUDIO_ENERGY,
    grid,
    gridWidth,
    gridHeight,
  } = options;

  const bassBoost = 1 + audio.bass * 0.38 + audio.kick * 0.42;
  const waveAmp = 0.04 + audio.mid * 0.22 + audio.kick * 0.08;
  const sparkle =
    audio.high > 0.02
      ? (deterministicHash(col + Math.floor(phase * 3), row) - 0.35) *
        audio.high *
        0.24
      : 0;

  let raw: number;
  if (grid && gridWidth > 0 && gridHeight > 0) {
    const gx = Math.min(gridWidth - 1, Math.max(0, Math.floor(nx * gridWidth)));
    const gy = Math.min(
      gridHeight - 1,
      Math.max(0, Math.floor(ny * gridHeight))
    );
    const sample = grid[gy * gridWidth + gx] ?? 0;
    const ripple =
      Math.sin(nx * 8.5 + phase) * Math.cos(ny * 6.5 - phase * 0.6) * waveAmp;
    const jitter = (deterministicHash(col, row) - 0.5) * 0.14;
    const spatialBias = fullBleed ? 0.88 : 0.62 + 0.42 * nx;
    raw = (sample * spatialBias * bassBoost + ripple + jitter + sparkle) * 0.9;
  } else {
    raw = proceduralField(nx, ny, col, row, phase) * bassBoost + sparkle;
  }

  let val: number;
  if (fullBleed) {
    // Full-screen player: frame the outer field vibrantly while keeping the
    // central cover art and bottom transport calm and legible.
    const cx = (nx - 0.5) * 1.45;
    const cy = (ny - 0.48) * 1.35;
    const centerDist = Math.sqrt(cx * cx + cy * cy);
    const centerCalm = 0.34 + 0.66 * smoothstep(0.18, 0.72, centerDist);
    const transportCalm = 1 - 0.66 * smoothstep(0.74, 0.94, ny);
    val = raw * centerCalm * transportCalm;
  } else {
    // Masthead: smooth Gaussian/smoothstep calm zones so breadcrumbs, cover
    // sleeve + title, barcode digits, and the lower audio controls stay legible
    // while leaving the open atmospheric sky above the title vivid.
    const topStripCalm = 0.36 + 0.64 * smoothstep(0.02, 0.12, ny);

    // Smooth elliptical calm around the cover & display title sitting in the
    // lower half of the hero zone
    const tx = (nx - 0.26) / 0.42;
    const ty = (ny - 0.44) / 0.28;
    const titleCalm = 1 - 0.66 * Math.exp(-(tx * tx + ty * ty) * 1.6);

    // Gentle softening behind the right-hand waveform & toolbar controls
    const sx = (nx - 0.78) / 0.34;
    const sy = (ny - 0.62) / 0.26;
    const specCalm = 1 - 0.44 * Math.exp(-(sx * sx + sy * sy) * 1.8);

    // Soft calm behind the top-right barcode digits pill
    const bx = (nx - 0.88) / 0.18;
    const by = (ny - 0.1) / 0.1;
    const barcodeCalm = 1 - 0.52 * Math.exp(-(bx * bx + by * by) * 2.0);

    // Smooth S-curve dissolve reaching zero well before the canvas bottom so
    // the lattice tapers naturally through glyph tiers with no hard horizon.
    const verticalDissolve = 1 - smoothstep(0.32, 0.92, ny);
    val =
      raw *
      topStripCalm *
      titleCalm *
      specCalm *
      barcodeCalm *
      verticalDissolve;
  }

  if (subtle) val *= 0.62;
  return Math.max(0, val);
}

/**
 * Maps a shaped cell intensity onto one of the 6 Marathon glyph tiers
 * (`0` = `·`, `1` = `/`, `2` = `×`, `3` = `◎`, `4` = `□`, `5` = `■`),
 * or `-1` when below the visible threshold.
 */
export function glyphTierFor(value: number): DitherGlyphTier | -1 {
  if (value < 0.14) return -1;
  if (value < 0.26) return 0;
  if (value < 0.39) return 1;
  if (value < 0.54) return 2;
  if (value < 0.69) return 3;
  if (value < 0.84) return 4;
  return 5;
}

/**
 * Pre-computed per-cell static weights for fast canvas rendering: calm-zone
 * masks, cover luminance samples (or procedural lobes), deterministic jitter,
 * and reusable 1-D trig scratch tables so animated frames do zero allocations
 * and no per-cell transcendental math.
 */
export interface DitherGridCache {
  readonly cols: number;
  readonly rows: number;
  readonly hasGrid: boolean;
  readonly subtle: boolean;
  readonly fullBleed: boolean;
  readonly grid: Float32Array | null;
  readonly base: Float32Array;
  readonly jitter: Float32Array;
  readonly weight: Float32Array;
  readonly sinCol: Float32Array;
  readonly cosRow: Float32Array;
}

/** Cheap deterministic integer hash in `[0, 1)` for high-frequency audio sparkle. */
export function fastSparkleHash(
  col: number,
  row: number,
  phaseStep: number
): number {
  let h =
    Math.imul((col + phaseStep) | 0, 374761393) ^ Math.imul(row | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export function buildDitherGridCache(
  cols: number,
  rows: number,
  grid: Float32Array | null,
  subtle: boolean,
  fullBleed: boolean
): DitherGridCache {
  const count = cols * rows;
  const hasGrid = grid !== null;
  const base = new Float32Array(count);
  const jitter = new Float32Array(count);
  const weight = new Float32Array(count);

  for (let row = 0; row < rows; row++) {
    const ny = row / rows;
    const topStripCalm = fullBleed
      ? 1
      : 0.36 + 0.64 * smoothstep(0.02, 0.12, ny);
    const verticalDissolve = fullBleed ? 1 : 1 - smoothstep(0.32, 0.92, ny);
    const transportCalm = fullBleed ? 1 - 0.66 * smoothstep(0.74, 0.94, ny) : 1;
    const ty = (ny - 0.44) / 0.28;
    const sy = (ny - 0.62) / 0.26;
    const by = (ny - 0.1) / 0.1;
    const cy = (ny - 0.48) * 1.35;
    const dy1 = (ny - 0.24) * 1.45;
    const dy2 = (ny - 0.14) * 1.9;
    const gy = hasGrid
      ? Math.min(
          DITHER_SAMPLE_H - 1,
          Math.max(0, Math.floor(ny * DITHER_SAMPLE_H))
        )
      : 0;
    const rowOffset = row * cols;

    for (let col = 0; col < cols; col++) {
      const nx = col / cols;
      const idx = rowOffset + col;

      let calm: number;
      if (fullBleed) {
        const cx = (nx - 0.5) * 1.45;
        const centerDist = Math.sqrt(cx * cx + cy * cy);
        const centerCalm = 0.34 + 0.66 * smoothstep(0.18, 0.72, centerDist);
        calm = centerCalm * transportCalm;
      } else {
        const tx = (nx - 0.26) / 0.42;
        const titleCalm = 1 - 0.66 * Math.exp(-(tx * tx + ty * ty) * 1.6);
        const sx = (nx - 0.78) / 0.34;
        const specCalm = 1 - 0.44 * Math.exp(-(sx * sx + sy * sy) * 1.8);
        const bx = (nx - 0.88) / 0.18;
        const barcodeCalm = 1 - 0.52 * Math.exp(-(bx * bx + by * by) * 2.0);
        calm =
          topStripCalm * titleCalm * specCalm * barcodeCalm * verticalDissolve;
      }
      if (subtle) calm *= 0.62;

      const hash = deterministicHash(col, row) - 0.5;
      if (hasGrid) {
        const gx = Math.min(
          DITHER_SAMPLE_W - 1,
          Math.max(0, Math.floor(nx * DITHER_SAMPLE_W))
        );
        const sample = grid[gy * DITHER_SAMPLE_W + gx] ?? 0;
        const spatialBias = fullBleed ? 0.88 : 0.62 + 0.42 * nx;
        const w = 0.9 * calm;
        base[idx] = sample * spatialBias * w;
        jitter[idx] = hash * 0.14 * w;
        weight[idx] = w;
      } else {
        const dx1 = (nx - 0.74) * 1.15;
        const lobe1 = Math.exp(-(dx1 * dx1 + dy1 * dy1) * 3.4);
        const dx2 = (nx - 0.38) * 1.3;
        const lobe2 = Math.exp(-(dx2 * dx2 + dy2 * dy2) * 5.2) * 0.7;
        base[idx] = (lobe1 + lobe2) * calm;
        jitter[idx] = hash * 0.22 * calm;
        weight[idx] = calm;
      }
    }
  }

  return {
    cols,
    rows,
    hasGrid,
    subtle,
    fullBleed,
    grid,
    base,
    jitter,
    weight,
    sinCol: new Float32Array(cols),
    cosRow: new Float32Array(rows),
  };
}
