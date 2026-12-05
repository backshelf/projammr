// Bundles the AudioWorklet processor to `public/dsp-processor.js`.
// Uses `Bun.build` directly instead of a `bun build ...` CLI script because
// Knip 6.50+ shadows `bun build` with the package's own `build` script
// (webpro-nl/knip#2523), causing ENOTDIR on Linux.

const result = await Bun.build({
  entrypoints: ["src/lib/dsp/processor.worklet.ts"],
  outdir: "public",
  naming: "dsp-processor.js",
  target: "browser",
  format: "esm",
  minify: true,
});

if (!result.success) {
  for (const log of result.logs) {
    console.error(log);
  }
  process.exit(1);
}
