import { describe, expect, it } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { MAX_REQUEST_BODY_BYTES } from "@workspace/settings/bounds";
import nextConfig from "./next.config";
import { OFFLINE_RELOAD_SCRIPT } from "./src/lib/offline-reload";
import { THEME_SCRIPT } from "./src/lib/theme/script";

async function sitePolicy() {
  const rules = (await nextConfig.headers?.()) ?? [];
  const site = rules.find((rule) => rule.source === "/:path*");
  return site?.headers.find(
    (header) => header.key === "Content-Security-Policy-Report-Only"
  )?.value;
}

describe("next.config headers", () => {
  it("allows each inline script by the sha256 hash of its exact text, and no other", async () => {
    const hashes = await Promise.all(
      [THEME_SCRIPT, OFFLINE_RELOAD_SCRIPT].map(async (script) => {
        const digest = await crypto.subtle.digest(
          "SHA-256",
          new TextEncoder().encode(script)
        );
        return `'sha256-${Buffer.from(digest).toString("base64")}'`;
      })
    );

    const scriptSrc = (await sitePolicy())
      ?.split("; ")
      .find((directive) => directive.startsWith("script-src "));
    expect(scriptSrc).toBe(
      `script-src 'self' 'wasm-unsafe-eval' ${hashes.join(" ")}`
    );
  });
});

const RELATIVE_JS_IMPORT = /\bfrom\s+["']\.\.?\/[^"'\n]+\.js["']/;

function collectTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      out.push(...collectTsFiles(full));
    } else if (entry.endsWith(".ts") && !entry.endsWith(".test.ts")) {
      out.push(full);
    }
  }
  return out;
}

describe("next.config.ts turbopack rules", () => {
  it("registers stripRelativeJsExtension for every NodeNext workspace package imported by client", () => {
    const packagesRoot = path.resolve(import.meta.dirname, "../../packages");
    const rules = Object.keys(nextConfig.turbopack?.rules ?? {});

    // Every workspace package with relative `.js` imports in `src/**/*.ts`
    // must be covered so Turbopack resolves them.
    const packagesWithRelativeJs: string[] = [];
    for (const pkg of readdirSync(packagesRoot)) {
      const srcDir = path.join(packagesRoot, pkg, "src");
      try {
        if (!statSync(srcDir).isDirectory()) continue;
      } catch {
        continue;
      }
      const hasRelativeJs = collectTsFiles(srcDir).some((file) =>
        RELATIVE_JS_IMPORT.test(readFileSync(file, "utf8"))
      );
      if (hasRelativeJs) packagesWithRelativeJs.push(pkg);
    }

    expect(packagesWithRelativeJs).toContain("media");
    for (const pkg of packagesWithRelativeJs) {
      expect(rules).toContain(`../../packages/${pkg}/src/**/*.ts`);
    }
  });
});

describe("next.config.ts proxyClientMaxBodySize", () => {
  it("covers MAX_UPLOAD_CEILING_MB plus the 1 MiB multipart upload envelope", () => {
    const raw = nextConfig.experimental?.proxyClientMaxBodySize;
    expect(typeof raw).toBe("string");
    const match = /^(\d+)mb$/i.exec(String(raw));
    expect(match).not.toBeNull();
    const configuredBytes = Number(match![1]) * 1024 * 1024;
    expect(configuredBytes).toBeGreaterThanOrEqual(MAX_REQUEST_BODY_BYTES);
  });
});
