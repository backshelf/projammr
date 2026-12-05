import { errorFields, log } from "./log.js";

const logger = log("server");

export type ShutdownOptions = {
  timeoutMs: number;
  stopTimers: () => void;
  beginShutdown: () => void;
  stopServer: () => Promise<void> | void;
  closeWorkerPool: () => Promise<void> | void;
  closeDb: () => Promise<void> | void;
  exit: (code: number) => void;
};

/**
 * Coordinates graceful server teardown: stops background timers, ends
 * long-lived HTTP connections, drains in-flight requests, closes worker
 * subprocesses, and closes the database pool before exiting.
 *
 * Calls are idempotent — duplicate signals (`SIGTERM` followed by `SIGINT`, or
 * an `uncaughtException` racing a signal) join the in-flight teardown instead
 * of running it twice.
 */
export function createShutdownController(options: ShutdownOptions): {
  shutdown: (reason: string, exitCode?: number) => Promise<void>;
  isShuttingDown: () => boolean;
} {
  let pending: Promise<void> | undefined;

  const shutdown = (reason: string, exitCode = 0): Promise<void> => {
    if (pending) return pending;

    pending = (async () => {
      logger.info("shutting down", { reason, exitCode });
      const timer = setTimeout(() => {
        logger.error("shutdown timed out", { reason });
        options.exit(1);
      }, options.timeoutMs);
      timer.unref();

      let finalExitCode = exitCode;
      try {
        options.stopTimers();
        options.beginShutdown();
        await options.stopServer();
        await options.closeWorkerPool();
        await options.closeDb();
      } catch (err) {
        logger.error("shutdown failed", errorFields(err));
        finalExitCode = 1;
      } finally {
        clearTimeout(timer);
      }

      options.exit(finalExitCode);
    })();

    return pending;
  };

  return {
    shutdown,
    isShuttingDown: () => pending !== undefined,
  };
}
