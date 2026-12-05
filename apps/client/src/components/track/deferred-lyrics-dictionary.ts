import type {
  LyricsDictionary,
  WordAnalysis,
} from "@workspace/ui/components/block-editor/lyrics/context";

export type DeferredLyricsController = {
  dictionary: LyricsDictionary;
  /** Opens the gate so queued and subsequent `analyze()` calls run. */
  activate: () => void;
  /** Resolves any waiting `analyze()` calls with `[]` without fetching. */
  dispose: () => void;
};

/**
 * Wraps a `LyricsDictionary` so `analyze()` waits until `activate()` is called
 * (once the lyrics editor is visible without an overlay covering it, or focused).
 * `rhymes()` and `synonyms()` only run on explicit typing triggers, so they
 * activate and forward immediately.
 */
export function createDeferredLyricsDictionary(
  inner: LyricsDictionary
): DeferredLyricsController {
  let active = false;
  let disposed = false;
  let resolveGate: (() => void) | null = null;
  const gate = new Promise<void>((resolve) => {
    resolveGate = resolve;
  });

  const activate = () => {
    if (active || disposed) return;
    active = true;
    resolveGate?.();
  };

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    resolveGate?.();
  };

  const dictionary: LyricsDictionary = {
    async analyze(words: string[]): Promise<WordAnalysis[]> {
      if (!active) {
        await gate;
      }
      if (disposed || !active) return [];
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
