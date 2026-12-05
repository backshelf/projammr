import type {
  LyricsDictionary,
  WordAnalysis,
} from "@workspace/ui/components/block-editor/lyrics/context";

export type DeferredLyricsController = {
  dictionary: LyricsDictionary;
  /** Opens the gate so queued and subsequent `analyze()` calls run. */
  activate: () => void;
  /** Resolves any currently waiting `analyze()` calls with `[]` without fetching. */
  dispose: () => void;
};

/**
 * Wraps a `LyricsDictionary` so `analyze()` waits until `activate()` is called
 * (once the lyrics editor is visible without an overlay covering it, or focused).
 * `dispose()` cancels only currently queued waiters without poisoning the
 * controller, so React StrictMode cleanup-then-remount cycles stay live.
 * `rhymes()` and `synonyms()` only run on explicit typing triggers, so they
 * activate and forward immediately.
 */
export function createDeferredLyricsDictionary(
  inner: LyricsDictionary
): DeferredLyricsController {
  let active = false;
  const waiters = new Set<(proceed: boolean) => void>();

  const flush = (proceed: boolean) => {
    for (const resolve of waiters) {
      resolve(proceed);
    }
    waiters.clear();
  };

  const activate = () => {
    if (active) return;
    active = true;
    flush(true);
  };

  const dispose = () => {
    flush(false);
  };

  const dictionary: LyricsDictionary = {
    async analyze(words: string[]): Promise<WordAnalysis[]> {
      if (!active) {
        const proceed = await new Promise<boolean>((resolve) => {
          waiters.add(resolve);
        });
        if (!proceed) return [];
      }
      return inner.analyze(words);
    },
    rhymes(word, signal) {
      activate();
      return inner.rhymes(word, signal);
    },
    synonyms(word, signal) {
      activate();
      return inner.synonyms(word, signal);
    },
  };

  return { dictionary, activate, dispose };
}
