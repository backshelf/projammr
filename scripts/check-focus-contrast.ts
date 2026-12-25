#!/usr/bin/env bun
/**
 * CI guardrail for WCAG 2.2 SC 1.4.11 (Non-text Contrast) and SC 2.4.7
 * (Focus Visible):
 *   1. Verifies interactive border and focus-ring tokens in foundation.css
 *      achieve >= 3.0:1 OKLCH-to-sRGB contrast against --paper and --paper-sunk
 *      in light and dark modes (including artwork-derived accent hues).
 *   2. Rejects translucent focus-ring utilities (ring-ring/<N>,
 *      ring-sidebar-ring/<N>, focus*:ring-art/<N>, ring-art/40, outline-ring/<N>)
 *      across packages/ui, apps/web, apps/client, and apps/desktop.
 *   3. Rejects bare `outline-none` / `focus:outline-none` declarations that
 *      lack a compensating focus indicator in the surrounding element/block.
 */

import { Glob } from "bun";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { ACCENT_TONES } from "../packages/ui/src/lib/art";

const ROOT = resolve(import.meta.dir, "..");
const FOUNDATION = resolve(ROOT, "packages/ui/src/styles/foundation.css");
const SCAN_ROOTS = [
  "packages/ui/src",
  "apps/web/src",
  "apps/client/src",
  "apps/desktop/src",
];

type Oklch = { L: number; C: number; H: number; alpha: number };

const enc = (c: number) =>
  c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055;
const dec = (c: number) =>
  c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
const contrastRatio = (a: number, b: number) =>
  (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

function oklchToLinearRgb(L: number, C: number, H: number): [number, number, number] {
  const hRad = (H * Math.PI) / 180;
  const a = C * Math.cos(hRad);
  const b = C * Math.sin(hRad);
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;
  const l = l_ ** 3;
  const m = m_ ** 3;
  const s = s_ ** 3;
  const clamp = (v: number) => Math.max(0, Math.min(1, v));
  return [
    clamp(+4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    clamp(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    clamp(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ];
}

const luminance = ([r, g, b]: readonly [number, number, number]) =>
  0.2126 * r + 0.7152 * g + 0.0722 * b;

function parseOklch(value: string): Oklch | null {
  const match = value.match(
    /^oklch\(([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+)%)?\)$/
  );
  if (!match) return null;
  return {
    L: Number(match[1]),
    C: Number(match[2]),
    H: Number(match[3]),
    alpha: match[4] ? Number(match[4]) / 100 : 1,
  };
}

function compositedLuminance(fg: Oklch, bg: Oklch): number {
  const fgRgb = oklchToLinearRgb(fg.L, fg.C, fg.H);
  const bgRgb = oklchToLinearRgb(bg.L, bg.C, bg.H);
  const out: [number, number, number] = [
    dec(fg.alpha * enc(fgRgb[0]) + (1 - fg.alpha) * enc(bgRgb[0])),
    dec(fg.alpha * enc(fgRgb[1]) + (1 - fg.alpha) * enc(bgRgb[1])),
    dec(fg.alpha * enc(fgRgb[2]) + (1 - fg.alpha) * enc(bgRgb[2])),
  ];
  return luminance(out);
}

function extractBlockTokens(css: string, selector: string): Record<string, string> {
  const stripped = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`(?:^|\\n)\\s*${escaped}\\s*\\{([\\s\\S]*?)\\n\\}`, "m");
  const match = stripped.match(re);
  if (!match) return {};
  const tokens: Record<string, string> = {};
  for (const line of match[1]!.split(";")) {
    const colon = line.indexOf(":");
    if (colon < 0) continue;
    const key = line.slice(0, colon).trim();
    const val = line.slice(colon + 1).replace(/\s+/g, " ").trim();
    if (key.startsWith("--")) tokens[key] = val;
  }
  return tokens;
}

function resolveToken(
  themeTokens: Record<string, string>,
  rootTokens: Record<string, string>,
  name: string
): string | undefined {
  let current = themeTokens[name] ?? rootTokens[name];
  for (let i = 0; i < 6 && current?.startsWith("var("); i++) {
    const ref = current.match(/^var\((--[a-z0-9-]+)\)$/)?.[1];
    if (!ref) break;
    current = themeTokens[ref] ?? rootTokens[ref];
  }
  return current;
}

const errors: string[] = [];

// 1. Check foundation.css token contrast
const foundationCss = readFileSync(FOUNDATION, "utf8");
const lightTokens = extractBlockTokens(foundationCss, ":root");
const darkTokens = extractBlockTokens(foundationCss, ".dark");

for (const [label, tokens, artTone] of [
  [
    "light (:root)",
    lightTokens,
    { L: ACCENT_TONES.art.lightness, C: ACCENT_TONES.art.maxChroma },
  ],
  [
    "dark (.dark)",
    darkTokens,
    { L: ACCENT_TONES.artDark.lightness, C: ACCENT_TONES.artDark.maxChroma },
  ],
] as const) {
  const paper = parseOklch(resolveToken(tokens, lightTokens, "--paper") ?? "");
  const paperSunk = parseOklch(
    resolveToken(tokens, lightTokens, "--paper-sunk") ?? ""
  );
  if (!paper || !paperSunk) {
    errors.push(`${label}: could not parse --paper or --paper-sunk`);
    continue;
  }
  const paperLum = luminance(oklchToLinearRgb(paper.L, paper.C, paper.H));
  const sunkLum = luminance(
    oklchToLinearRgb(paperSunk.L, paperSunk.C, paperSunk.H)
  );

  for (const name of ["--rule-strong", "--input", "--ring", "--sidebar-ring"]) {
    const raw = resolveToken(tokens, lightTokens, name);
    const parsed = raw ? parseOklch(raw) : null;
    if (!parsed) {
      errors.push(`${label}: could not parse ${name} (${raw ?? "missing"})`);
      continue;
    }
    const vsPaper = contrastRatio(compositedLuminance(parsed, paper), paperLum);
    const vsSunk = contrastRatio(compositedLuminance(parsed, paperSunk), sunkLum);
    if (vsPaper < 3.0) {
      errors.push(
        `${label} ${name} (${raw}) vs --paper = ${vsPaper.toFixed(2)}:1 (< 3.0:1)`
      );
    }
    if (vsSunk < 3.0) {
      errors.push(
        `${label} ${name} (${raw}) vs --paper-sunk = ${vsSunk.toFixed(2)}:1 (< 3.0:1)`
      );
    }
  }

  for (let hue = 0; hue < 360; hue += 15) {
    const artLum = luminance(oklchToLinearRgb(artTone.L, artTone.C, hue));
    const vsPaper = contrastRatio(artLum, paperLum);
    const vsSunk = contrastRatio(artLum, sunkLum);
    if (vsPaper < 3.0 || vsSunk < 3.0) {
      errors.push(
        `${label} artwork hue ${hue} fails 3.0:1 (paper=${vsPaper.toFixed(2)}, sunk=${vsSunk.toFixed(2)})`
      );
    }
  }
}

if (/outline-ring\/\d+/.test(foundationCss)) {
  errors.push("packages/ui/src/styles/foundation.css: translucent outline-ring/<N> is disallowed");
}
if (!foundationCss.includes("@utility focus-ring")) {
  errors.push("packages/ui/src/styles/foundation.css: missing @utility focus-ring");
}
if (!foundationCss.includes("@utility focus-ring-inset")) {
  errors.push("packages/ui/src/styles/foundation.css: missing @utility focus-ring-inset");
}

// 2. Scan source files for translucent focus rings & uncompensated outline-none
const TRANSLUCENT_RING_RE =
  /\b(?:(?:[a-z0-9-[\]/:]+:)?ring-(?:ring|sidebar-ring)\/\d+|(?:focus(?:-visible|-within)?|group-focus-visible\/[a-z0-9-]+):ring-art\/\d+|ring-art\/40|outline-ring\/\d+)\b/;
const BARE_OUTLINE_NONE_RE = /\b(?:focus(?:-visible)?:)?outline-none\b/;
const FOCUS_REPLACEMENT_RE =
  /focus-ring|focus-visible:|focus-within:|group-focus-visible\/|data-highlighted:|data-\[highlighted\]:|data-selected:|tabIndex=\{-1\}|role="dialog"|DialogPrimitive|PopoverPrimitive|SheetPrimitive|CommandPrimitive\.List|TabsPrimitive\.Panel|shadow-overlay|export const POPUP\b|in-data-\[slot=compose-field\]|focus-exempt:/;

for (const relRoot of SCAN_ROOTS) {
  const absRoot = resolve(ROOT, relRoot);
  const glob = new Glob("**/*.{ts,tsx,astro,css}");
  for await (const relFile of glob.scan(absRoot)) {
    if (relFile.endsWith(".test.ts") || relFile.endsWith(".test.tsx")) continue;
    const absFile = resolve(absRoot, relFile);
    const displayPath = `${relRoot}/${relFile}`;
    const content = readFileSync(absFile, "utf8");
    const lines = content.split("\n");

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!;
      const ringMatch = line.match(TRANSLUCENT_RING_RE);
      if (ringMatch) {
        errors.push(
          `${displayPath}:${i + 1}: translucent focus ring "${ringMatch[0]}" fails WCAG 1.4.11; use focus-ring or focus-ring-inset`
        );
      }

      if (
        !relFile.endsWith(".css") &&
        BARE_OUTLINE_NONE_RE.test(line)
      ) {
        const windowStart = Math.max(0, i - 10);
        const windowEnd = Math.min(lines.length, i + 25);
        const context = lines.slice(windowStart, windowEnd).join("\n");
        if (!FOCUS_REPLACEMENT_RE.test(context)) {
          // Allow prompt.tsx inner input inside a focus-within:focus-ring-inset wrapper
          const wideContext = lines
            .slice(Math.max(0, i - 70), windowEnd)
            .join("\n");
          if (!/focus-within:focus-ring/.test(wideContext)) {
            errors.push(
              `${displayPath}:${i + 1}: bare outline-none without a replacement focus indicator`
            );
          }
        }
      }
    }
  }
}

if (errors.length > 0) {
  console.error("Focus & border contrast check failed:\n");
  for (const err of errors) {
    console.error(`  - ${err}`);
  }
  process.exit(1);
}

console.log("Focus & border contrast check passed (all tokens >= 3.0:1, 0 translucent rings, 0 bare outline-none).");
