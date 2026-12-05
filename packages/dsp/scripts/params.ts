// Writes src/params.ts from the parameter table in rust/src/play/params.rs.
// `cargo test` fails until the committed file matches the table again.
import { fileURLToPath } from "node:url";
import { $ } from "bun";

export const CRATE = fileURLToPath(new URL("../rust/", import.meta.url));
export const OUT = fileURLToPath(new URL("../src/params.ts", import.meta.url));

if (import.meta.main) {
  const text = await $`cargo run --quiet --example params`.cwd(CRATE).text();
  await Bun.write(OUT, text);
  console.log(`wrote ${OUT}`);
}
