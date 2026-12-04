/**
 * Runs a test command with a whole-run wall-clock timeout so a leaked handle
 * or stalled worker cannot hang the suite indefinitely. Stdout and stderr
 * stream directly to the caller's terminal.
 *
 * Usage:
 *   bun scripts/run-tests.ts [--label=name] [--timeout-ms=300000] [--pool-max=8] -- <cmd...>
 */

const DEFAULT_TIMEOUT_MS = 300_000;

function parseArgs(argv: string[]): {
  label: string;
  timeoutMs: number;
  poolMax?: number;
  command: string[];
} {
  let label = "tests";
  let timeoutMs = DEFAULT_TIMEOUT_MS;
  let poolMax: number | undefined;
  const sep = argv.indexOf("--");
  const flagArgs = sep === -1 ? [] : argv.slice(0, sep);
  const command = sep === -1 ? argv : argv.slice(sep + 1);

  for (const arg of flagArgs) {
    if (arg.startsWith("--label=")) {
      label = arg.slice("--label=".length) || label;
    } else if (arg.startsWith("--timeout-ms=")) {
      const parsed = Number(arg.slice("--timeout-ms=".length));
      if (!Number.isFinite(parsed) || parsed <= 0) {
        throw new Error(`Invalid --timeout-ms value: ${arg}`);
      }
      timeoutMs = parsed;
    } else if (arg.startsWith("--pool-max=")) {
      const parsed = Number(arg.slice("--pool-max=".length));
      if (!Number.isInteger(parsed) || parsed <= 0) {
        throw new Error(`Invalid --pool-max value: ${arg}`);
      }
      poolMax = parsed;
    } else {
      throw new Error(`Unknown flag: ${arg}`);
    }
  }

  if (command.length === 0) {
    throw new Error("Missing command after --");
  }

  return { label, timeoutMs, poolMax, command };
}

function killTree(proc: Bun.Subprocess): void {
  if (process.platform === "win32" && proc.pid > 0) {
    try {
      Bun.spawnSync(["taskkill", "/T", "/F", "/PID", String(proc.pid)], {
        stdio: ["ignore", "ignore", "ignore"],
      });
    } catch {
      // Fall back to direct kill below.
    }
  }
  try {
    proc.kill("SIGKILL");
  } catch {
    // Already exited.
  }
}

const { label, timeoutMs, poolMax, command } = parseArgs(process.argv.slice(2));
const resolved = [
  command[0] === "bun" ? process.execPath : command[0]!,
  ...command.slice(1),
];

const env: Record<string, string | undefined> = { ...process.env };
if (poolMax !== undefined && !env.DB_POOL_MAX) {
  env.DB_POOL_MAX = String(poolMax);
}

const proc = Bun.spawn(resolved, {
  stdin: "inherit",
  stdout: "inherit",
  stderr: "inherit",
  env,
});

let timedOut = false;
const timer = setTimeout(() => {
  timedOut = true;
  console.error(
    `[run-tests] ${label} timed out after ${timeoutMs}ms; terminating process tree (pid ${proc.pid}).`
  );
  killTree(proc);
}, timeoutMs);
timer.unref();

const onSignal = (signal: NodeJS.Signals) => {
  clearTimeout(timer);
  killTree(proc);
  process.exit(signal === "SIGINT" ? 130 : 143);
};

process.on("SIGINT", onSignal);
process.on("SIGTERM", onSignal);

const exitCode = await proc.exited;
clearTimeout(timer);
process.off("SIGINT", onSignal);
process.off("SIGTERM", onSignal);

process.exit(timedOut ? 124 : exitCode);
