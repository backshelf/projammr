/** Cap DOM repaints to ~30 fps so 60–120 Hz displays avoid redundant work. */
export const DEFAULT_FRAME_MS = 33;

interface FrameLoopOptions {
  /** Minimum interval in ms between `onFrame` invocations (0 or omitted runs every frame). */
  minFrameMs?: number;
  /** Optional upper bound in ms for the `dtMs` argument passed to `onFrame`. */
  maxDtMs?: number;
}

function isDocumentHidden(): boolean {
  return typeof document !== "undefined" && document.hidden;
}

/**
 * Runs a visibility-aware `requestAnimationFrame` loop with optional frame
 * throttling and delta clamping. Pauses automatically while the document is
 * hidden and resets the reference timestamp on resume so `dtMs` never jumps
 * after backgrounding. Returning `false` from `onFrame` stops the loop.
 */
export function startFrameLoop(
  onFrame: (dtMs: number, now: number) => boolean | void,
  options?: FrameLoopOptions
): () => void {
  const minFrameMs = options?.minFrameMs ?? 0;
  const maxDtMs = options?.maxDtMs;

  let frame = 0;
  let stopped = false;
  let lastTime = 0;
  let hasRun = false;

  const stop = () => {
    if (stopped) return;
    stopped = true;
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", onVisibility);
    }
    if (frame) {
      cancelAnimationFrame(frame);
      frame = 0;
    }
  };

  const tick = (now: number) => {
    frame = 0;
    if (stopped || isDocumentHidden()) return;
    const elapsed = now - lastTime;
    if (hasRun && minFrameMs > 0 && elapsed < minFrameMs) {
      frame = requestAnimationFrame(tick);
      return;
    }
    hasRun = true;
    lastTime = now;
    const clamped = Math.max(0, elapsed);
    const dtMs = maxDtMs !== undefined ? Math.min(maxDtMs, clamped) : clamped;
    const keepGoing = onFrame(dtMs, now);
    if (stopped || keepGoing === false) {
      stop();
      return;
    }
    if (!isDocumentHidden()) {
      frame = requestAnimationFrame(tick);
    }
  };

  const schedule = () => {
    if (
      !stopped &&
      !isDocumentHidden() &&
      !frame &&
      typeof requestAnimationFrame !== "undefined"
    ) {
      lastTime = performance.now();
      hasRun = false;
      frame = requestAnimationFrame(tick);
    }
  };

  const onVisibility = () => {
    if (isDocumentHidden()) {
      if (frame) {
        cancelAnimationFrame(frame);
        frame = 0;
      }
    } else {
      schedule();
    }
  };

  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", onVisibility);
  }
  schedule();

  return stop;
}
