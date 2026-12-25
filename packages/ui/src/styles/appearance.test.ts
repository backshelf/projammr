import {
  APPEARANCE,
  ART_FALLBACK_PROPERTY,
  type AppearanceKey,
} from "@workspace/ui/lib/appearance";
import { ACCENT_TONES, artVarsFromAccent } from "@workspace/ui/lib/art";
import { describe, expect, it } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

type Block = {
  prelude: string;
  context: string[];
  declarations: Record<string, string>;
};

function parse(css: string): Block[] {
  const source = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const blocks: Block[] = [];
  const stack: Block[] = [];
  let buffer = "";
  let quote: string | null = null;
  let depth = 0;

  const declare = (text: string) => {
    const statement = text.trim();
    const top = stack.at(-1);
    if (!statement || !top || statement.startsWith("@")) return;
    const colon = statement.indexOf(":");
    if (colon < 0) return;
    top.declarations[statement.slice(0, colon).trim()] = statement
      .slice(colon + 1)
      .replace(/\s+/g, " ")
      .trim();
  };

  for (const char of source) {
    if (quote) {
      buffer += char;
      if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      buffer += char;
    } else if (char === "(") {
      depth++;
      buffer += char;
    } else if (char === ")") {
      depth--;
      buffer += char;
    } else if (char === ";" && depth === 0) {
      declare(buffer);
      buffer = "";
    } else if (char === "{" && depth === 0) {
      const block: Block = {
        prelude: buffer.replace(/\s+/g, " ").trim(),
        context: stack.map((b) => b.prelude),
        declarations: {},
      };
      blocks.push(block);
      stack.push(block);
      buffer = "";
    } else if (char === "}" && depth === 0) {
      declare(buffer);
      buffer = "";
      stack.pop();
    } else {
      buffer += char;
    }
  }
  return blocks;
}

const STYLES = [
  "foundation.css",
  "atmosphere.css",
  "doc-prose.css",
  "block-editor.css",
  "block-editor-lyrics.css",
  "motion.css",
];
const files = Object.fromEntries(
  STYLES.map((name) => [
    name,
    parse(readFileSync(join(import.meta.dir, name), "utf8")),
  ])
);
const all = Object.values(files).flat();

const selectorOf = (block: Block) =>
  [...block.context, block.prelude].join(" ");

function rulesFor(key: AppearanceKey, value: string) {
  const needle = `[${APPEARANCE[key].attribute}="${value}"]`;
  return all.filter(
    (block) =>
      selectorOf(block).includes(needle) &&
      Object.keys(block.declarations).length > 0
  );
}

function token(file: string, selector: string, name: string) {
  const block = files[file]!.find(
    (b) =>
      b.prelude === selector && b.context.length === 0 && name in b.declarations
  );
  return block?.declarations[name];
}

describe("appearance stylesheet invariants", () => {
  it("matches the APPEARANCE contract on :root with rules for every non-default value and none outside it", () => {
    const entries = Object.entries(APPEARANCE) as [
      AppearanceKey,
      (typeof APPEARANCE)[AppearanceKey],
    ][];
    const attributes = new Map<string, AppearanceKey>(
      entries.map(([key, entry]) => [entry.attribute, key])
    );

    for (const [key, entry] of entries) {
      for (const value of entry.values) {
        const matched = rulesFor(key, value);
        if (value === entry.default) {
          expect(matched, `${entry.attribute}=${value}`).toEqual([]);
        } else {
          expect(matched.length, `${entry.attribute}=${value}`).toBeGreaterThan(
            0
          );
        }
      }
    }

    const names = entries.map(([, entry]) => entry.attribute);
    for (const block of all) {
      const selector = selectorOf(block);
      if (names.some((name) => selector.includes(`[${name}=`))) {
        expect(selector, selector).toMatch(/:root/);
      }
      for (const [, attribute = "", value = ""] of selector.matchAll(
        /\[(data-[a-z]+)="([^"]*)"\]/g
      )) {
        const key = attributes.get(attribute);
        if (!key) continue;
        expect(APPEARANCE[key].values as readonly string[], selector).toContain(
          value
        );
      }
    }
  });

  it("holds --ink-faint and .on-art-soft at WCAG AA (>= 4.5:1) in light and dark modes", () => {
    const achromaticLuminance = (value: string | undefined) => {
      const match = value?.match(/^oklch\(([\d.]+)\s+0\s+0\)$/);
      expect(match, value).not.toBeNull();
      const L = Number(match![1]);
      return L * L * L;
    };
    const contrastRatio = (a: number, b: number) =>
      (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

    for (const selector of [":root", ".dark"]) {
      const faint = achromaticLuminance(
        token("foundation.css", selector, "--ink-faint")
      );
      const paper = achromaticLuminance(
        token("foundation.css", selector, "--paper")
      );
      const paperSunk = achromaticLuminance(
        token("foundation.css", selector, "--paper-sunk")
      );
      expect(contrastRatio(faint, paper), selector).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(faint, paperSunk), selector).toBeGreaterThanOrEqual(
        4.5
      );
    }

    const color = token("atmosphere.css", ".on-art-soft", "color");
    const match = color?.match(
      /^color-mix\(in oklab, var\(--ink\) ([\d.]+)%, transparent\)$/
    );
    expect(match, color).not.toBeNull();
    const alpha = Number(match![1]) / 100;
    const enc = (c: number) =>
      c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055;
    const dec = (c: number) =>
      c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    const over = (fg: number, a: number, bg: number) => a * fg + (1 - a) * bg;

    for (const { selector, coverL, artAlpha, scrimDip } of [
      { selector: ":root", coverL: 0.25, artAlpha: 0.85, scrimDip: 0.34 },
      { selector: ".dark", coverL: 0.85, artAlpha: 0.7, scrimDip: 0.3 },
    ]) {
      const paperS = enc(
        achromaticLuminance(token("foundation.css", selector, "--paper"))
      );
      const inkS = enc(
        achromaticLuminance(token("foundation.css", selector, "--ink"))
      );
      const bgS = over(
        paperS,
        scrimDip,
        over(enc(coverL ** 3), artAlpha, paperS)
      );
      expect(
        contrastRatio(dec(over(inkS, alpha, bgS)), dec(bgS)),
        selector
      ).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("holds interactive border and focus-ring tokens at WCAG 1.4.11 (>= 3.0:1) in light and dark modes", () => {
    const enc = (c: number) =>
      c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055;
    const dec = (c: number) =>
      c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    const contrastRatio = (a: number, b: number) =>
      (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    const oklchToLinearRgb = (L: number, C: number, H: number) => {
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
      ] as const;
    };
    const luminance = (rgb: readonly [number, number, number]) =>
      0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
    const resolveToken = (selector: string, name: string): string => {
      let current = token("foundation.css", selector, name);
      for (let i = 0; i < 6 && current?.startsWith("var("); i++) {
        const ref = current.match(/^var\((--[a-z0-9-]+)\)$/)?.[1];
        if (!ref) break;
        current =
          token("foundation.css", selector, ref) ??
          token("foundation.css", ":root", ref);
      }
      expect(current, `${selector} ${name}`).toBeDefined();
      return current!;
    };
    const parseOklch = (value: string) => {
      const m = value.match(
        /^oklch\(([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+)%)?\)$/
      );
      expect(m, value).not.toBeNull();
      return {
        L: Number(m![1]),
        C: Number(m![2]),
        H: Number(m![3]),
        alpha: m![4] ? Number(m![4]) / 100 : 1,
      };
    };
    const compositedLuminance = (
      fg: ReturnType<typeof parseOklch>,
      bg: ReturnType<typeof parseOklch>
    ) => {
      const fgRgb = oklchToLinearRgb(fg.L, fg.C, fg.H);
      const bgRgb = oklchToLinearRgb(bg.L, bg.C, bg.H);
      const out = [0, 1, 2].map((i) =>
        dec(fg.alpha * enc(fgRgb[i]!) + (1 - fg.alpha) * enc(bgRgb[i]!))
      ) as [number, number, number];
      return luminance(out);
    };

    for (const selector of [":root", ".dark"]) {
      const paper = parseOklch(resolveToken(selector, "--paper"));
      const paperSunk = parseOklch(resolveToken(selector, "--paper-sunk"));
      const paperLum = luminance(oklchToLinearRgb(paper.L, paper.C, paper.H));
      const sunkLum = luminance(
        oklchToLinearRgb(paperSunk.L, paperSunk.C, paperSunk.H)
      );

      for (const name of [
        "--rule-strong",
        "--input",
        "--ring",
        "--sidebar-ring",
      ]) {
        const fg = parseOklch(resolveToken(selector, name));
        expect(
          contrastRatio(compositedLuminance(fg, paper), paperLum),
          `${selector} ${name} on --paper`
        ).toBeGreaterThanOrEqual(3.0);
        expect(
          contrastRatio(compositedLuminance(fg, paperSunk), sunkLum),
          `${selector} ${name} on --paper-sunk`
        ).toBeGreaterThanOrEqual(3.0);
      }

      const artChipBase = files["foundation.css"]!.find(
        (b) => b.prelude === "@utility art-chip" && b.context.length === 0
      );
      expect(artChipBase?.declarations["background-color"]).toBe(
        "var(--paper)"
      );
      expect(artChipBase?.declarations.color).toBe("var(--art)");

      const artChipMix = files["foundation.css"]!.find(
        (b) =>
          b.prelude.startsWith("@supports") &&
          b.context.includes("@utility art-chip")
      );
      const artChipHoverBase = files["foundation.css"]!.find(
        (b) => b.prelude === "@utility art-chip-hover" && b.context.length === 0
      );
      expect(artChipHoverBase?.declarations["background-color"]).toBe(
        "var(--paper-sunk)"
      );
      const artChipHoverMix = files["foundation.css"]!.find(
        (b) =>
          b.prelude.startsWith("@supports") &&
          b.context.includes("@utility art-chip-hover")
      );

      const parsePaperArtMix = (value: string | undefined) => {
        const match = value?.match(
          /^color-mix\(in oklab, var\(--paper\) ([\d.]+)%, var\(--art\) ([\d.]+)%\)$/
        );
        expect(match, value).not.toBeNull();
        const paperPct = Number(match![1]) / 100;
        const artPct = Number(match![2]) / 100;
        expect(paperPct + artPct).toBeCloseTo(1, 5);
        return { paperPct, artPct };
      };

      const chipMix = parsePaperArtMix(
        artChipMix?.declarations["background-color"]
      );
      const chipHoverMix = parsePaperArtMix(
        artChipHoverMix?.declarations["background-color"]
      );

      const tone =
        selector === ":root" ? ACCENT_TONES.art : ACCENT_TONES.artDark;
      for (let hue = 0; hue < 360; hue++) {
        const artLum = luminance(
          oklchToLinearRgb(tone.lightness, tone.maxChroma, hue)
        );
        expect(
          contrastRatio(artLum, paperLum),
          `${selector} artwork hue ${hue} on --paper`
        ).toBeGreaterThanOrEqual(4.5);
        expect(
          contrastRatio(artLum, sunkLum),
          `${selector} artwork hue ${hue} on --paper-sunk`
        ).toBeGreaterThanOrEqual(4.5);

        const chipLum = luminance(
          oklchToLinearRgb(
            chipMix.paperPct * paper.L + chipMix.artPct * tone.lightness,
            chipMix.artPct * tone.maxChroma,
            hue
          )
        );
        expect(
          contrastRatio(artLum, chipLum),
          `${selector} artwork hue ${hue} on art-chip`
        ).toBeGreaterThanOrEqual(4.5);

        const chipHoverLum = luminance(
          oklchToLinearRgb(
            chipHoverMix.paperPct * paper.L +
              chipHoverMix.artPct * tone.lightness,
            chipHoverMix.artPct * tone.maxChroma,
            hue
          )
        );
        expect(
          contrastRatio(artLum, chipHoverLum),
          `${selector} artwork hue ${hue} on art-chip-hover`
        ).toBeGreaterThanOrEqual(4.5);
      }
    }

    const foundationSource = readFileSync(
      join(import.meta.dir, "foundation.css"),
      "utf8"
    );
    expect(foundationSource).not.toMatch(/outline-ring\/\d+/);
    expect(foundationSource).toContain("@apply border-border outline-ring;");

    const focusRing = files["foundation.css"]!.find(
      (b) => b.prelude === "@utility focus-ring"
    );
    expect(focusRing?.declarations.outline).toBe("2px solid var(--ring)");
    expect(focusRing?.declarations["box-shadow"]).toContain("var(--paper)");

    const focusRingInset = files["foundation.css"]!.find(
      (b) => b.prelude === "@utility focus-ring-inset"
    );
    expect(focusRingInset?.declarations.outline).toBe("2px solid transparent");
    expect(focusRingInset?.declarations["box-shadow"]).toContain("var(--ring)");
    expect(focusRingInset?.declarations["box-shadow"]).toContain(
      "var(--paper)"
    );
  });

  it("maintains ordered text scales above the micro floor and maps Tailwind stock steps", () => {
    const SCALE = [
      "--t-micro",
      "--t-small",
      "--t-body",
      "--t-lead",
      "--t-section",
      "--t-subtitle",
      "--t-title",
      "--t-display",
    ];
    const rem = (value: string | undefined) =>
      Number(value?.replace("rem", ""));
    const scaleOf = (value: string) =>
      rulesFor("text", value).find((b) => "--t-body" in b.declarations)!
        .declarations;
    const floor = rem(token("foundation.css", ":root", "--t-micro"));

    for (const value of ["sm", "lg", "xl"]) {
      const scale = scaleOf(value);
      expect(Object.keys(scale).sort(), value).toEqual([...SCALE].sort());
      const steps = SCALE.slice(0, -1).map((name) => rem(scale[name]));
      expect(steps, value).toEqual([...steps].sort((a, b) => a - b));
      expect(new Set(steps.slice(1)).size, value).toBe(steps.length - 1);
      expect(rem(scale["--t-micro"]), value).toBeGreaterThanOrEqual(floor);
      expect(
        rulesFor("text", value).some((b) => "--text-sm" in b.declarations),
        value
      ).toBe(true);
    }

    const md = rem(token("foundation.css", ":root", "--t-body"));
    const body = ["sm", "lg", "xl"].map((v) => rem(scaleOf(v)["--t-body"]));
    expect([body[0], md, body[1], body[2]]).toEqual(
      [body[0]!, md, body[1]!, body[2]!].sort((a, b) => a - b)
    );
  });

  it("gives every prefers-reduced-motion rule a matching data-motion override and reduce twin", () => {
    const REDUCE = "@media (prefers-reduced-motion: reduce)";
    const OS = ':where(:root:not([data-motion="full"]))';
    const FORCED = ':where(:root[data-motion="reduce"])';

    for (const block of all) {
      if (!block.context.includes(REDUCE) && block.prelude !== REDUCE) continue;
      if (block.context.some((c) => c.startsWith("@custom-variant"))) continue;
      if (block.prelude === REDUCE) continue;
      expect(selectorOf(block), selectorOf(block)).toContain(
        ':root:not([data-motion="full"])'
      );
    }

    const os = all.filter(
      (b) => b.context.includes(REDUCE) && b.prelude.startsWith(OS)
    );
    expect(os.length).toBeGreaterThan(0);
    for (const block of os) {
      const twin = all.find(
        (b) =>
          b.context.length === 0 &&
          b.prelude === block.prelude.replaceAll(OS, FORCED)
      );
      expect(twin?.declarations, block.prelude).toEqual(block.declarations);
    }
  });

  it("derives accent fallback tokens in sync with ACCENT_TONES and cascades before inline cover vars", () => {
    const foundation = files["foundation.css"]!;
    const carrier = `[style*="${ART_FALLBACK_PROPERTY}:"]`;
    const fallback = foundation.find(
      (b) => b.prelude === carrier && b.context.length === 0
    )!;
    const derivation = foundation.find(
      (b) =>
        b.prelude === carrier &&
        b.context.includes("@supports (color: oklch(from white l c h))")
    )!;
    const TOKENS = {
      art: "--art-fallback-light",
      glow: "--art-fallback-glow-light",
      artDark: "--art-fallback-dark",
      glowDark: "--art-fallback-glow-dark",
    } as const;

    for (const [role, name] of Object.entries(TOKENS) as [
      keyof typeof TOKENS,
      string,
    ][]) {
      const match = derivation.declarations[name]?.match(
        /^oklch\( ?from var\(--art-fallback\) ([\d.]+) min\(c(?: \* ([\d.]+))?, ([\d.]+)\) h ?\)$/
      );
      expect(match, derivation.declarations[name]).not.toBeNull();
      const [, lightness, scale = "1", max] = match!;
      expect({
        lightness: Number(lightness),
        chromaScale: Number(scale),
        maxChroma: Number(max),
      }).toEqual(ACCENT_TONES[role]);
    }

    expect(fallback.declarations["--art"]).toBe(`var(${TOKENS.art})`);
    const at = (prelude: string) =>
      foundation.findIndex((b) => b.prelude.startsWith(prelude));
    expect(at(carrier)).toBeLessThan(at('[style*="--art-light"]'));
    expect(at(`.dark${carrier}`)).toBeLessThan(
      at('.dark [style*="--art-dark"]')
    );

    const grey = artVarsFromAccent(null, null);
    expect(grey["--art-light"]).toBe(
      `var(${TOKENS.art}, ${token("foundation.css", ":root", "--art")})`
    );
    expect(grey["--art-dark"]).toBe(
      `var(${TOKENS.artDark}, ${token("foundation.css", ".dark", "--art")})`
    );
    const style = Object.entries(grey)
      .map(([n, v]) => `${n}:${v}`)
      .join(";");
    expect(style).not.toContain(`${ART_FALLBACK_PROPERTY}:`);
  });

  it("preserves lyrics gutter layout and empty placeholder when syllables/rhymes are off", () => {
    const offRule = (attribute: string) =>
      files["block-editor-lyrics.css"]!.find((b) =>
        b.prelude.includes(`[${attribute}="off"]`)
      )!;

    const syllables = offRule("data-lyrics-syllables");
    expect(syllables.prelude).toContain("::before");
    expect(syllables.declarations.content).toBe('""');

    const rhymes = offRule("data-lyrics-rhymes");
    expect(rhymes.prelude).toContain("::after");
    expect(rhymes.prelude).toContain(":not( [data-is-only-empty-block] )");
    expect(rhymes.declarations.content).toBe("none !important");
  });

  it("zeroes --dock on phones when body[data-keyboard] is active and scales density around 1", () => {
    const keyboard = files["foundation.css"]!.find(
      (b) =>
        b.prelude === "body[data-keyboard]" &&
        b.context.join() === "@media (width < 768px)"
    );
    expect(keyboard?.declarations["--dock"]).toBe("0px");

    const factor = (value: string) =>
      Number(rulesFor("density", value)[0]?.declarations["--density"]);
    expect(factor("compact")).toBeLessThan(1);
    expect(factor("spacious")).toBeGreaterThan(1);
  });

  it("computes desktop --dock from the taller active floating player or bulk bar", () => {
    expect(token("foundation.css", ":root", "--floating-player")).toBe("0px");
    expect(token("foundation.css", ":root", "--bulk-bar")).toBe("0px");
    expect(
      token("foundation.css", ":root", "--floating-player-height")
    ).toBeDefined();
    expect(token("foundation.css", ":root", "--bulk-bar-height")).toBeDefined();

    const desktopRule = (prelude: string) =>
      files["foundation.css"]!.find(
        (b) =>
          b.prelude === prelude &&
          b.context.join() === "@media (width >= 768px)"
      );

    expect(desktopRule("body")?.declarations["--dock"]).toBe(
      "max(var(--floating-player), var(--bulk-bar))"
    );
    expect(
      desktopRule('body:has([data-slot="music-player"][data-floating])')
        ?.declarations["--floating-player"]
    ).toBe("var(--floating-player-height)");
    expect(
      desktopRule('body:has([data-slot="bulk-bar-desktop"])')?.declarations[
        "--bulk-bar"
      ]
    ).toBe("var(--bulk-bar-height)");
  });

  it("routes html and .doc through --font-body so data-font switches chrome and prose together", () => {
    const htmlRule = files["foundation.css"]!.find(
      (b) => b.prelude === "html" && b.context.join() === "@layer base"
    );
    expect(htmlRule?.declarations["font-family"]).toBe("var(--font-body)");

    const docRule = files["doc-prose.css"]!.find(
      (b) => b.prelude === ".doc" && b.context.length === 0
    );
    expect(docRule?.declarations["--font-doc"]).toBe("var(--font-body)");

    expect(rulesFor("font", "mono")[0]?.declarations["--font-body"]).toBe(
      "var(--font-mono)"
    );
    expect(rulesFor("font", "serif")[0]?.declarations["--font-body"]).toBe(
      "var(--font-system-serif)"
    );
  });

  it("halts ambient wash drift and releases grain will-change on phones", () => {
    const phoneMotion = files["motion.css"]!.filter(
      (b) => b.context.join() === "@media (width < 768px)"
    );
    const halted = phoneMotion.find((b) =>
      b.prelude.includes(".wash__lobe--deep")
    );
    expect(halted?.declarations.animation).toBe("none");

    const grain = phoneMotion.find(
      (b) =>
        b.prelude.includes(".wash::after") && "will-change" in b.declarations
    );
    expect(grain?.declarations["will-change"]).toBe("auto");
  });

  it("places the phone and coarse-pointer 16px auto-zoom floor after heading/section and editor sizing rules", () => {
    const prose = files["doc-prose.css"]!;
    const headingIndex = prose.findIndex(
      (b) =>
        b.context.length === 0 &&
        b.prelude.includes('[data-content-type="heading"]') &&
        b.prelude.includes('[data-content-type="section"]') &&
        b.declarations["font-size"] === "var(--t-small) !important"
    );
    const proseMobileFloorIndex = prose.findIndex(
      (b) =>
        b.context.join() === "@media (width < 768px), (pointer: coarse)" &&
        b.prelude.includes('[data-content-type="heading"]') &&
        b.prelude.includes('[data-content-type="section"]') &&
        b.declarations["font-size"] === "max(1rem, var(--t-body)) !important"
    );

    expect(headingIndex).toBeGreaterThanOrEqual(0);
    expect(proseMobileFloorIndex).toBeGreaterThan(headingIndex);

    const editor = files["block-editor.css"]!;
    const editorBaseIndex = editor.findIndex(
      (b) =>
        b.context.length === 0 &&
        b.prelude.includes(".bn-editor") &&
        b.prelude.includes("[contenteditable]") &&
        b.declarations["font-size"] === "var(--t-body) !important"
    );
    const editorMobileFloorIndex = editor.findIndex(
      (b) =>
        b.context.join() === "@media (width < 768px), (pointer: coarse)" &&
        b.prelude.includes(".bn-editor") &&
        b.prelude.includes("[contenteditable]") &&
        b.declarations["font-size"] === "max(1rem, var(--t-body)) !important"
    );

    expect(editorBaseIndex).toBeGreaterThanOrEqual(0);
    expect(editorMobileFloorIndex).toBeGreaterThan(editorBaseIndex);
  });

  it("resolves every non-glob @source directive in globals.css to an existing path", () => {
    const globals = readFileSync(join(import.meta.dir, "globals.css"), "utf8");
    const sources = [...globals.matchAll(/@source\s+"([^"]+)";/g)].map(
      (m) => m[1]!
    );
    expect(sources.length).toBeGreaterThan(0);
    for (const target of sources) {
      if (target.includes("*")) continue;
      expect(existsSync(resolve(import.meta.dir, target)), target).toBe(true);
    }
  });

  it("emits Tailwind utilities only from globals.css, never from the lazily loaded sheets", () => {
    const globals = readFileSync(join(import.meta.dir, "globals.css"), "utf8");
    expect(globals).toContain('@source "../../node_modules/@blocknote/shadcn"');

    // A lazy sheet's utilities would load after the root sheet's and beat its
    // responsive variants at equal specificity.
    for (const file of [
      "doc-prose.css",
      "block-editor.css",
      "block-editor-lyrics.css",
    ]) {
      const css = readFileSync(join(import.meta.dir, file), "utf8");
      expect(css, file).not.toMatch(/@(import|source|tailwind)\b/);
    }
  });

  it("keeps resting lyrics styles out of the editor-only sheets", () => {
    const find = (file: string) =>
      files[file]!.find(
        (b) => b.prelude === '.doc-surface[data-variant="lyrics"]'
      );
    expect(find("doc-prose.css")?.declarations["max-width"]).toBe("none");
    expect(find("block-editor-lyrics.css")).toBeUndefined();
  });

  it("gates grain-shift activation to desktop viewports and covers removed toasts under reduced motion", () => {
    const grainRules = files["atmosphere.css"]!.filter((b) =>
      b.declarations.animation?.includes("grain-shift")
    );
    expect(grainRules.length).toBeGreaterThan(0);
    for (const rule of grainRules) {
      expect(rule.context, selectorOf(rule)).toContain(
        "@media (width >= 768px)"
      );
    }

    const reducedRemovedToast = files["motion.css"]!.find(
      (b) =>
        b.prelude === "@variant motion-reduce" &&
        b.context.some(
          (ctx) =>
            ctx.includes("[data-sonner-toast].cn-toast") &&
            ctx.includes('[data-removed="true"]')
        ) &&
        b.declarations["transition-property"] === "opacity, height"
    );
    expect(reducedRemovedToast).toBeDefined();
  });

  it("defines hit-target-24 in foundation.css and expands block-editor.css checklist checkboxes on default and coarse pointers", () => {
    const hitTarget = files["foundation.css"]!.find(
      (b) =>
        b.prelude === "&::after" && b.context.includes("@utility hit-target-24")
    );
    expect(hitTarget?.declarations.position).toBe("absolute");
    expect(hitTarget?.declarations.content).toBe('""');
    expect(hitTarget?.declarations.inset).toBe(
      "min(0px, calc((100% - 1.5rem) / 2))"
    );

    const editor = files["block-editor.css"]!;
    const checkboxBase = editor.find(
      (b) =>
        b.context.length === 0 &&
        b.prelude.includes('[data-content-type="checkListItem"]') &&
        b.prelude.endsWith('input[type="checkbox"]')
    );
    expect(checkboxBase?.declarations.position).toBe("relative");

    const checkboxDefaultBefore = editor.find(
      (b) =>
        b.context.length === 0 &&
        b.prelude.includes('[data-content-type="checkListItem"]') &&
        b.prelude.endsWith('input[type="checkbox"]::before')
    );
    expect(checkboxDefaultBefore?.declarations.position).toBe("absolute");
    expect(checkboxDefaultBefore?.declarations.inset).toBe("-0.3125rem");

    const checkboxCoarseBefore = editor.find(
      (b) =>
        b.context.join() === "@media (pointer: coarse)" &&
        b.prelude.includes('[data-content-type="checkListItem"]') &&
        b.prelude.endsWith('input[type="checkbox"]::before')
    );
    expect(checkboxCoarseBefore?.declarations.inset).toBe("-0.9375rem");
  });

  it("defines --accessory-bar clearance tokens and activates them across phones and tablets when the bar is mounted", () => {
    expect(token("foundation.css", ":root", "--accessory-bar-height")).toBe(
      "3.5rem"
    );
    expect(token("foundation.css", ":root", "--accessory-bar")).toBe("0px");

    const active = files["foundation.css"]!.find(
      (b) =>
        b.prelude === 'body:has([data-slot="editor-accessory-bar"])' &&
        b.context.length === 0
    );
    expect(active?.declarations["--accessory-bar"]).toBe(
      "var(--accessory-bar-height)"
    );
  });
});
