import { defineConfig, devices } from "@playwright/test";
import { OWNER_STATE } from "./tests/fixtures";

/** The first sign-up: the `setup` project's one spec, which no other project runs. */
const SIGN_UP_SPEC = /sign-up\.spec\.ts$/;

/** Overlay/drawer Back-button dismissal specs exercised on WebKit (no CloseWatcher). */
const OVERLAY_BACK_SPEC = /overlay-back\.spec\.ts$/;

/**
 * The browser suite runs against the stack `src/stack.ts` brings up, and it
 * needs that stack to be fresh: the first sign-up makes the instance admin and
 * closes registration behind it, so the `setup` project (which signs the owner
 * up through the UI) fails on an instance that already has accounts. Bring the
 * stack down and up again before every run.
 *
 * `setup` saves the owner's session; every other project depends on it and
 * starts signed in.
 */
export default defineConfig({
  testDir: "./tests",
  // The specs share one instance and build on the owner's account, so they run
  // one at a time.
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: process.env.CI
    ? [["list"], ["html", { open: "never" }]]
    : [["list"]],
  // A CI runner draws in software while it also runs the whole stack, and its
  // WebKit can take seconds over one drawer.
  timeout: 90_000,
  expect: { timeout: 20_000 },
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "https://localhost",
    // The stack's certificate comes from a CA generated per stack. The smoke
    // proves the TLS path with verification on; the browser does not repeat it.
    ignoreHTTPSErrors: true,
    trace: "retain-on-failure",
  },
  projects: [
    { name: "setup", testMatch: SIGN_UP_SPEC },
    {
      name: "chromium",
      testIgnore: SIGN_UP_SPEC,
      dependencies: ["setup"],
      use: { ...devices["Desktop Chrome"], storageState: OWNER_STATE },
    },
    {
      name: "webkit",
      testMatch: OVERLAY_BACK_SPEC,
      dependencies: ["setup"],
      use: { ...devices["Desktop Safari"], storageState: OWNER_STATE },
    },
  ],
});
