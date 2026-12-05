import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import { stubGlobal, unstubAllGlobals } from "@workspace/test/globals";
import {
  LyricsContext,
  type LyricsDictionary,
} from "@workspace/ui/components/block-editor/lyrics/context";
import { use, useEffect } from "react";
import { createDeferredLyricsDictionary } from "./deferred-lyrics-dictionary";

let currentSearch = "";
mock.module("next/navigation", () => ({
  useRouter: () => ({ replace: mock(), push: mock(), refresh: mock() }),
  usePathname: () => "/project/5/track/10",
  useSearchParams: () => new URLSearchParams(currentSearch),
}));

const { DeferredLyricsGate } = await import("./DeferredLyricsGate");

function EagerEditor() {
  const lyrics = use(LyricsContext);
  useEffect(() => {
    void lyrics?.dictionary.analyze(["nightfall", "echo"]);
  }, [lyrics?.dictionary]);
  return <textarea aria-label="Lyrics body" />;
}

type ObserverCallback = (entries: { isIntersecting: boolean }[]) => void;

function stubIntersectionObserver() {
  const observers: { cb: ObserverCallback; disconnected: boolean }[] = [];
  class FakeIntersectionObserver {
    private entry: { cb: ObserverCallback; disconnected: boolean };
    constructor(cb: ObserverCallback) {
      this.entry = { cb, disconnected: false };
      observers.push(this.entry);
    }
    observe() {}
    disconnect() {
      this.entry.disconnected = true;
    }
  }
  stubGlobal("IntersectionObserver", FakeIntersectionObserver);
  return {
    trigger(isIntersecting: boolean) {
      for (const o of observers) {
        if (!o.disconnected) o.cb([{ isIntersecting }]);
      }
    },
  };
}

afterEach(() => {
  cleanup();
  unstubAllGlobals();
  currentSearch = "";
});

describe("DeferredLyricsGate", () => {
  it("defers dictionary.analyze while off-screen or while ?studio= drawer is open, and runs once visible with drawer closed", async () => {
    const io = stubIntersectionObserver();
    const analyze = mock(async () => []);
    const dictionary: LyricsDictionary = {
      analyze,
      rhymes: mock(async () => ({ perfect: [], near: [] })),
      synonyms: mock(async () => []),
    };

    currentSearch = "studio=overview&session=1";
    const { rerender } = render(
      <LyricsContext
        value={{ dictionary, prefixes: { rhyme: null, synonym: null } }}
      >
        <DeferredLyricsGate>
          <EagerEditor />
        </DeferredLyricsGate>
      </LyricsContext>
    );

    // Intersecting behind the open Studio drawer keeps analyze deferred.
    act(() => io.trigger(true));
    await Promise.resolve();
    expect(analyze).not.toHaveBeenCalled();

    // Closing the Studio drawer while visible flushes the deferred analyze call.
    currentSearch = "";
    rerender(
      <LyricsContext
        value={{ dictionary, prefixes: { rhyme: null, synonym: null } }}
      >
        <DeferredLyricsGate>
          <EagerEditor />
        </DeferredLyricsGate>
      </LyricsContext>
    );

    await waitFor(() => {
      expect(analyze).toHaveBeenCalledWith(["nightfall", "echo"]);
    });
  });

  it("activates deferred analysis on focus even before IntersectionObserver reports visibility", async () => {
    stubIntersectionObserver();
    const analyze = mock(async () => []);
    const dictionary: LyricsDictionary = {
      analyze,
      rhymes: mock(async () => ({ perfect: [], near: [] })),
      synonyms: mock(async () => []),
    };

    render(
      <LyricsContext
        value={{ dictionary, prefixes: { rhyme: null, synonym: null } }}
      >
        <DeferredLyricsGate>
          <EagerEditor />
        </DeferredLyricsGate>
      </LyricsContext>
    );

    await Promise.resolve();
    expect(analyze).not.toHaveBeenCalled();

    fireEvent.focus(screen.getByLabelText("Lyrics body"));
    await waitFor(() => {
      expect(analyze).toHaveBeenCalledWith(["nightfall", "echo"]);
    });
  });

  it("resolves queued analyze with [] without fetching when disposed before activation", async () => {
    const analyze = mock(async () => []);
    const controller = createDeferredLyricsDictionary({
      analyze,
      rhymes: mock(async () => ({ perfect: [], near: [] })),
      synonyms: mock(async () => []),
    });

    const pending = controller.dictionary.analyze(["midnight"]);
    controller.dispose();
    expect(await pending).toEqual([]);
    expect(analyze).not.toHaveBeenCalled();
  });
});
