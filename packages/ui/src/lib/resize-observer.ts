/** Trailing settle delay for heavy ResizeObserver callbacks. */
export const RESIZE_SETTLE_MS = 120;

export interface ElementSize {
  width: number;
  height: number;
}

export interface DebouncedResizeOptions {
  /** Trailing debounce delay in milliseconds. Defaults to {@link RESIZE_SETTLE_MS}. */
  delayMs?: number;
  /** Synchronous size reader used on mount and as a fallback when an observer entry has no rect. */
  measure?: (element: Element) => ElementSize;
  /** When true, delivers an initial 0×0 measurement synchronously on mount. */
  emitZeroInitial?: boolean;
}

function defaultMeasure(element: Element): ElementSize {
  const rect = element.getBoundingClientRect();
  return { width: rect.width, height: rect.height };
}

/**
 * Observes an element's size changes with a trailing debounce so expensive
 * canvas reallocations, style reads, and layout recalculations run once after
 * resize settles rather than on every intermediate frame.
 *
 * The first non-zero measurement runs synchronously on mount (or immediately
 * upon the first non-zero ResizeObserver delivery if the element mounted at
 * 0×0) so initial paint never waits for the debounce timer.
 */
export function observeDebouncedResize(
  element: Element,
  onResize: (size: ElementSize) => void,
  options: DebouncedResizeOptions = {}
): () => void {
  const {
    delayMs = RESIZE_SETTLE_MS,
    measure = defaultMeasure,
    emitZeroInitial = false,
  } = options;

  let timer: ReturnType<typeof setTimeout> | null = null;
  let lastEmitted: ElementSize | null = null;
  let hasNonZeroEmit = false;

  const emit = (size: ElementSize) => {
    if (
      lastEmitted !== null &&
      lastEmitted.width === size.width &&
      lastEmitted.height === size.height
    ) {
      return;
    }
    lastEmitted = size;
    if (size.width > 0 || size.height > 0) {
      hasNonZeroEmit = true;
    }
    onResize(size);
  };

  const initial = measure(element);
  if (emitZeroInitial || initial.width > 0 || initial.height > 0) {
    emit(initial);
  }

  if (typeof ResizeObserver === "undefined") {
    return () => {};
  }

  const observer = new ResizeObserver((entries) => {
    const entry = entries[0];
    const next: ElementSize =
      entry && (entry.contentRect.width > 0 || entry.contentRect.height > 0)
        ? {
            width: entry.contentRect.width,
            height: entry.contentRect.height,
          }
        : measure(element);

    if (
      lastEmitted !== null &&
      lastEmitted.width === next.width &&
      lastEmitted.height === next.height
    ) {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      return;
    }

    if (!hasNonZeroEmit && (next.width > 0 || next.height > 0)) {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      emit(next);
      return;
    }

    if (timer !== null) {
      clearTimeout(timer);
    }
    timer = setTimeout(() => {
      timer = null;
      emit(next);
    }, delayMs);
  });

  observer.observe(element);

  return () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    observer.disconnect();
  };
}
