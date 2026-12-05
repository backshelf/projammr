import { describe, expect, it } from "bun:test";
import { startPolicyTimer, stopAllPolicyTimers } from "./policy-timer.js";
import { createShutdownController } from "./shutdown.js";

describe("createShutdownController", () => {
  it("runs teardown steps in order, is idempotent on duplicate signals, and propagates exit code", async () => {
    const events: string[] = [];
    let releaseServerStop!: () => void;
    const serverStopped = new Promise<void>((resolve) => {
      releaseServerStop = resolve;
    });

    const controller = createShutdownController({
      timeoutMs: 10_000,
      stopTimers: () => events.push("stopTimers"),
      beginShutdown: () => events.push("beginShutdown"),
      stopServer: async () => {
        events.push("stopServer:start");
        await serverStopped;
        events.push("stopServer:done");
      },
      closeWorkerPool: () => {
        events.push("closeWorkerPool");
      },
      closeDb: async () => {
        events.push("closeDb");
      },
      exit: (code) => {
        events.push(`exit:${code}`);
      },
    });

    expect(controller.isShuttingDown()).toBe(false);
    const first = controller.shutdown("SIGTERM", 0);
    const second = controller.shutdown("SIGINT", 0);
    expect(controller.isShuttingDown()).toBe(true);

    releaseServerStop();
    await Promise.all([first, second]);

    expect(events).toEqual([
      "stopTimers",
      "beginShutdown",
      "stopServer:start",
      "stopServer:done",
      "closeWorkerPool",
      "closeDb",
      "exit:0",
    ]);
  });

  it("exits non-zero on uncaughtException shutdown and stops registered policy timers", async () => {
    const exitCodes: number[] = [];
    let fired = 0;
    startPolicyTimer(
      () => {
        fired += 1;
      },
      { intervalMs: () => 60_000 }
    );

    const controller = createShutdownController({
      timeoutMs: 10_000,
      stopTimers: stopAllPolicyTimers,
      beginShutdown: () => {},
      stopServer: async () => {},
      closeWorkerPool: () => {},
      closeDb: async () => {},
      exit: (code) => {
        exitCodes.push(code);
      },
    });

    await controller.shutdown("uncaughtException", 1);
    expect(exitCodes).toEqual([1]);
    expect(fired).toBe(0);
  });
});
