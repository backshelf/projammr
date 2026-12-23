import { describe, expect, it } from "bun:test";
import { readFileSync, statSync } from "node:fs";
import path from "node:path";

interface FontSrcEntry {
  path: string;
  weight?: string;
  style?: string;
}

interface FontDeclaration {
  prop: string;
  value: string;
}

interface LocalFontOptions {
  src: string | FontSrcEntry[];
  variable?: string;
  weight?: string;
  style?: string;
  display?: string;
  preload?: boolean;
  adjustFontFallback?: "Arial" | "Times New Roman" | false;
  declarations?: FontDeclaration[];
}

interface ParsedLocalFont {
  variableName: string;
  src: FontSrcEntry[];
  variable?: string;
  display?: string;
  preload: boolean;
  style?: string;
  declarations: FontDeclaration[];
}

const LAYOUT_PATH = path.join(import.meta.dir, "layout.tsx");

function extractBalancedObject(source: string, openBraceIndex: number): string {
  let depth = 0;
  let quote: '"' | "'" | "`" | null = null;
  for (let i = openBraceIndex; i < source.length; i++) {
    const ch = source[i];
    if (quote) {
      if (ch === "\\") {
        i++;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
    } else if (ch === "{") {
      depth++;
    } else if (ch === "}") {
      depth--;
      if (depth === 0) {
        return source.slice(openBraceIndex, i + 1);
      }
    }
  }
  throw new Error("Unclosed object literal in localFont() call");
}

function parseLocalFonts(filePath: string): ParsedLocalFont[] {
  const source = readFileSync(filePath, "utf8");
  const pattern = /const\s+(\w+)\s*=\s*localFont\(\s*\{/g;
  const fonts: ParsedLocalFont[] = [];

  for (const match of source.matchAll(pattern)) {
    const variableName = match[1];
    if (!variableName) continue;
    const openBraceIndex = (match.index ?? 0) + match[0].length - 1;
    const objectSource = extractBalancedObject(source, openBraceIndex);
    // `next/font/local` requires statically analyzable literals only.
    const options = new Function(
      `return (${objectSource});`
    )() as LocalFontOptions;
    const src: FontSrcEntry[] = Array.isArray(options.src)
      ? options.src
      : [
          {
            path: options.src,
            weight: options.weight,
            style: options.style,
          },
        ];

    fonts.push({
      variableName,
      src,
      variable: options.variable,
      display: options.display,
      // `next/font/local` defaults `preload` to true when omitted.
      preload: options.preload ?? true,
      style: options.style,
      declarations: options.declarations ?? [],
    });
  }

  return fonts;
}

describe("RootLayout localFont preloads", () => {
  const fonts = parseLocalFonts(LAYOUT_PATH);

  it("preloads only Redaction35.woff2 and IBMPlexSans-Variable.woff2 (84,588 bytes)", () => {
    const preloadedFiles = fonts
      .filter((font) => font.preload)
      .flatMap((font) => font.src.map((entry) => entry.path));

    expect(preloadedFiles.map((p) => path.basename(p)).sort()).toEqual([
      "IBMPlexSans-Variable.woff2",
      "Redaction35.woff2",
    ]);

    const totalBytes = preloadedFiles.reduce((sum, relPath) => {
      const absPath = path.resolve(path.dirname(LAYOUT_PATH), relPath);
      return sum + statSync(absPath).size;
    }, 0);
    expect(totalBytes).toBe(84_588);
  });

  it("registers all 8 WOFF2 font faces with display: swap on disk", () => {
    const allFiles = fonts.flatMap((font) =>
      font.src.map((entry) => entry.path)
    );

    expect(allFiles.map((p) => path.basename(p)).sort()).toEqual([
      "DepartureMono-Regular.woff2",
      "IBMPlexMono-500.woff2",
      "IBMPlexMono-600.woff2",
      "IBMPlexMono.woff2",
      "IBMPlexSans-Italic-Variable.woff2",
      "IBMPlexSans-Variable.woff2",
      "Redaction.woff2",
      "Redaction35.woff2",
    ]);

    for (const relPath of allFiles) {
      const absPath = path.resolve(path.dirname(LAYOUT_PATH), relPath);
      expect(statSync(absPath).size).toBeGreaterThan(0);
    }

    for (const font of fonts) {
      expect(font.display).toBe("swap");
    }
  });

  it("decouples IBMPlexSans-Italic-Variable into a non-preloaded fontSans italic face", () => {
    const italic = fonts.find((font) =>
      font.src.some(
        (entry) =>
          path.basename(entry.path) === "IBMPlexSans-Italic-Variable.woff2"
      )
    );

    expect(italic).toBeDefined();
    expect(italic?.preload).toBe(false);
    expect(italic?.style).toBe("italic");
    expect(italic?.declarations).toContainEqual({
      prop: "font-family",
      value: "fontSans",
    });
  });

  it("preserves all five foundation CSS custom property names", () => {
    const variables = fonts
      .map((font) => font.variable)
      .filter((v): v is string => Boolean(v))
      .sort();

    expect(variables).toEqual([
      "--font-display-clean",
      "--font-heading",
      "--font-mono",
      "--font-sans",
      "--font-sub",
    ]);
  });
});
