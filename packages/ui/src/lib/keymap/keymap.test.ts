import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest,
  mock,
} from "bun:test";
import { CHORD_WINDOW_MS, createKeymap } from "./keymap";
import { formatAriaKeyShortcuts, formatCombo } from "./format";
import type { Binding, KeymapOptions, KeymapRun } from "./types";

type FakeTarget = {
  tagName: string;
  isContentEditable?: boolean;
  role?: string;
};

function keydown(
  key: string,
  options: {
    meta?: boolean;
    ctrl?: boolean;
    shift?: boolean;
    alt?: boolean;
    target?: FakeTarget;
    repeat?: boolean;
    defaultPrevented?: boolean;
  } = {}
) {
  const target = options.target;
  return {
    key,
    metaKey: options.meta ?? false,
    ctrlKey: options.ctrl ?? false,
    shiftKey: options.shift ?? false,
    altKey: options.alt ?? false,
    repeat: options.repeat ?? false,
    defaultPrevented: options.defaultPrevented ?? false,
    target: (target
      ? {
          tagName: target.tagName,
          isContentEditable: target.isContentEditable ?? false,
          getAttribute: (name: string) =>
            name === "role" ? (target.role ?? null) : null,
        }
      : null) as unknown as EventTarget | null,
    preventDefault: mock(),
  };
}

const binding = (
  overrides: Partial<Binding> & Pick<Binding, "id" | "keys">
): Binding => ({
  scope: "global",
  label: overrides.id,
  ...overrides,
});

function setup(
  bindings: Binding[],
  options: Partial<Omit<KeymapOptions, "bindings" | "onRun">> = {}
) {
  const runs: [string, KeymapRun][] = [];
  const keymap = createKeymap({
    bindings,
    onRun: (id, run) => runs.push([id, run]),
    ...options,
  });
  const ran = () => runs.map(([id]) => id);
  const press = (...keys: string[]) => {
    for (const key of keys) keymap.dispatch(keydown(key));
  };
  return { keymap, runs, ran, press };
}

beforeEach(() => {
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
});

describe("dispatch & targets", () => {
  it("dispatches matched bindings, consumes events, supports repeat opt-in, and rejects invalid grammar", () => {
    expect(() => setup([binding({ id: "bad", keys: ["g t t"] })])).toThrow(
      /bad/
    );

    const { keymap, runs, ran } = setup([
      binding({ id: "mute", keys: ["m"] }),
      binding({ id: "down", keys: ["down"] }),
      binding({ id: "next", keys: ["j"] }),
      binding({ id: "track.next", keys: ["shift+j"] }),
      binding({ id: "undo", keys: ["mod+z"] }),
      binding({ id: "redo", keys: ["mod+shift+z"] }),
    ]);

    keymap.dispatch(keydown("m", { defaultPrevented: true }));
    keymap.dispatch(keydown("m", { repeat: true }));
    const unbound = keydown("q");
    keymap.dispatch(unbound);
    expect(ran()).toEqual([]);
    expect(unbound.preventDefault).not.toHaveBeenCalled();

    const matched = keydown("m");
    keymap.dispatch(matched);
    expect(matched.preventDefault).toHaveBeenCalledTimes(1);
    keymap.dispatch(keydown("ArrowDown"));
    keymap.dispatch(keydown("j"));
    keymap.dispatch(keydown("J"));
    keymap.dispatch(keydown("z", { meta: true }));
    keymap.dispatch(keydown("z", { meta: true, shift: true }));
    expect(runs).toEqual([
      ["mute", { count: 1, combo: "m" }],
      ["down", { count: 1, combo: "ArrowDown" }],
      ["next", { count: 1, combo: "j" }],
      ["track.next", { count: 1, combo: "shift+j" }],
      ["undo", { count: 1, combo: "mod+z" }],
      ["redo", { count: 1, combo: "mod+shift+z" }],
    ]);

    const repeating = setup([binding({ id: "down", keys: ["j"] })], {
      repeat: true,
    });
    repeating.keymap.dispatch(keydown("j"));
    repeating.keymap.dispatch(keydown("j", { repeat: true }));
    expect(repeating.ran()).toEqual(["down", "down"]);
  });

  it("defers activation keys on focused controls and blocks non-allowInInput bindings while typing", () => {
    const { keymap, ran } = setup([
      binding({ id: "play", keys: ["space"] }),
      binding({ id: "open", keys: ["Enter"] }),
      binding({ id: "close", keys: ["Escape"], allowInInput: true }),
      binding({ id: "down", keys: ["j"], countable: true }),
      binding({ id: "top", keys: ["g g"] }),
    ]);

    keymap.dispatch(keydown(" ", { target: { tagName: "BUTTON" } }));
    keymap.dispatch(keydown("Enter", { target: { tagName: "A" } }));
    keymap.dispatch(
      keydown(" ", { target: { tagName: "DIV", role: "slider" } })
    );
    keymap.dispatch(keydown(" ", { target: { tagName: "INPUT" } }));
    keymap.dispatch(keydown("5", { target: { tagName: "TEXTAREA" } }));
    keymap.dispatch(keydown("g", { target: { tagName: "TEXTAREA" } }));
    expect(keymap.state()).toMatchObject({ pending: [], count: null });
    expect(ran()).toEqual([]);

    keymap.dispatch(keydown(" ", { target: { tagName: "DIV" } }));
    keymap.dispatch(keydown("Escape", { target: { tagName: "INPUT" } }));
    expect(ran()).toEqual(["play", "close"]);

    // Non-widget landmark/container roles (TableScroll region, Constellation
    // img, dialog, group, presentation) must not block Space or Enter.
    for (const role of ["region", "img", "dialog", "group", "presentation"]) {
      const before = ran().length;
      keymap.dispatch(keydown(" ", { target: { tagName: "DIV", role } }));
      keymap.dispatch(keydown("Enter", { target: { tagName: "DIV", role } }));
      expect(ran().slice(before), role).toEqual(["play", "open"]);
    }
  });

  it("supports per-binding allowRepeat while consuming non-repeating bound keys and leaving unbound or typing targets uncanceled", () => {
    let volumeEnabled = false;
    const { keymap, ran } = setup([
      binding({ id: "down", keys: ["ArrowDown"], allowRepeat: true }),
      binding({ id: "play", keys: ["space"] }),
      binding({
        id: "volume",
        keys: ["-"],
        allowRepeat: true,
        when: () => volumeEnabled,
      }),
      binding({
        id: "grid.down",
        keys: ["ArrowRight"],
        scope: "grid",
        allowRepeat: true,
      }),
      binding({ id: "close", keys: ["Escape"], allowInInput: true }),
      binding({
        id: "input.step",
        keys: ["ArrowUp"],
        allowInInput: true,
        allowRepeat: true,
      }),
    ]);

    // allowRepeat: true runs on repeat and consumes the event.
    const downFirst = keydown("ArrowDown");
    const downRepeat = keydown("ArrowDown", { repeat: true });
    keymap.dispatch(downFirst);
    keymap.dispatch(downRepeat);
    expect(downRepeat.preventDefault).toHaveBeenCalledTimes(1);
    expect(ran()).toEqual(["down", "down"]);

    // Bound key without allowRepeat consumes repeat without running again.
    const playFirst = keydown(" ");
    const playRepeat = keydown(" ", { repeat: true });
    keymap.dispatch(playFirst);
    keymap.dispatch(playRepeat);
    expect(playRepeat.preventDefault).toHaveBeenCalledTimes(1);
    expect(ran()).toEqual(["down", "down", "play"]);

    // Inactive scope or false `when` guard leaves repeated events uncanceled.
    const gatedRepeat = keydown("-", { repeat: true });
    const scopedRepeat = keydown("ArrowRight", { repeat: true });
    keymap.dispatch(gatedRepeat);
    keymap.dispatch(scopedRepeat);
    expect(gatedRepeat.preventDefault).not.toHaveBeenCalled();
    expect(scopedRepeat.preventDefault).not.toHaveBeenCalled();

    volumeEnabled = true;
    const activeGatedRepeat = keydown("-", { repeat: true });
    keymap.dispatch(activeGatedRepeat);
    expect(activeGatedRepeat.preventDefault).toHaveBeenCalledTimes(1);
    expect(ran()).toEqual(["down", "down", "play", "volume"]);

    // Unbound keys remain uncanceled on repeat.
    const unboundRepeat = keydown("q", { repeat: true });
    keymap.dispatch(unboundRepeat);
    expect(unboundRepeat.preventDefault).not.toHaveBeenCalled();

    // Typing targets leave non-allowInInput repeats uncanceled so native repeat works.
    const inputArrowDown = keydown("ArrowDown", {
      repeat: true,
      target: { tagName: "INPUT" },
    });
    const inputSpace = keydown(" ", {
      repeat: true,
      target: { tagName: "TEXTAREA" },
    });
    keymap.dispatch(inputArrowDown);
    keymap.dispatch(inputSpace);
    expect(inputArrowDown.preventDefault).not.toHaveBeenCalled();
    expect(inputSpace.preventDefault).not.toHaveBeenCalled();

    // allowInInput bindings consume repeats and only re-run when allowRepeat is true.
    const inputEscRepeat = keydown("Escape", {
      repeat: true,
      target: { tagName: "INPUT" },
    });
    const inputStepRepeat = keydown("ArrowUp", {
      repeat: true,
      target: { tagName: "INPUT" },
    });
    keymap.dispatch(inputEscRepeat);
    keymap.dispatch(inputStepRepeat);
    expect(inputEscRepeat.preventDefault).toHaveBeenCalledTimes(1);
    expect(inputStepRepeat.preventDefault).toHaveBeenCalledTimes(1);
    expect(ran()).toEqual(["down", "down", "play", "volume", "input.step"]);

    // allowRepeat: false overrides keymap-level repeat: true.
    const optOut = setup(
      [binding({ id: "mute", keys: ["m"], allowRepeat: false })],
      { repeat: true }
    );
    const muteRepeat = keydown("m", { repeat: true });
    optOut.keymap.dispatch(keydown("m"));
    optOut.keymap.dispatch(muteRepeat);
    expect(muteRepeat.preventDefault).toHaveBeenCalledTimes(1);
    expect(optOut.ran()).toEqual(["mute"]);
  });

  it("blocks repeated digits from mutating counts and repeated chord openers from starting, completing, or breaking chords", () => {
    const { keymap, press, ran, runs } = setup([
      binding({ id: "down", keys: ["j"], countable: true, allowRepeat: true }),
      binding({ id: "top", keys: ["g g"] }),
      binding({ id: "tracks", keys: ["g t"] }),
      binding({ id: "seek5", keys: ["5"], yieldsToCount: true }),
    ]);

    // Holding a digit does not append extra digits to the pending count.
    press("5");
    const repeatDigit = keydown("5", { repeat: true });
    keymap.dispatch(repeatDigit);
    expect(repeatDigit.preventDefault).toHaveBeenCalledTimes(1);
    expect(keymap.state().count).toBe(5);
    expect(ran()).toEqual([]);

    // First j consumes count 5; subsequent held j repeats step by 1.
    press("j");
    const repeatJ = keydown("j", { repeat: true });
    keymap.dispatch(repeatJ);
    expect(repeatJ.preventDefault).toHaveBeenCalledTimes(1);
    expect(runs).toEqual([
      ["down", { count: 5, combo: "j" }],
      ["down", { count: 1, combo: "j" }],
    ]);

    // A repeated digit with no pending count does not start a count buffer.
    keymap.dispatch(keydown("3", { repeat: true }));
    expect(keymap.state().count).toBeNull();

    // Holding a chord opener neither completes `g g` nor breaks the pending chord.
    press("g");
    const repeatOpener = keydown("g", { repeat: true });
    keymap.dispatch(repeatOpener);
    expect(repeatOpener.preventDefault).toHaveBeenCalledTimes(1);
    expect(keymap.state().pending).toEqual(["g"]);
    expect(ran()).toEqual(["down", "down"]);

    // Repeating an unbound key while a chord is pending does not break it or consume it.
    const repeatUnbound = keydown("q", { repeat: true });
    keymap.dispatch(repeatUnbound);
    expect(repeatUnbound.preventDefault).not.toHaveBeenCalled();
    expect(keymap.state().pending).toEqual(["g"]);

    // The pending chord can still be completed by a real second press.
    press("t");
    expect(ran()).toEqual(["down", "down", "tracks"]);

    // A repeated chord opener with no pending chord does not open a new chord.
    const loneRepeatOpener = keydown("g", { repeat: true });
    keymap.dispatch(loneRepeatOpener);
    expect(loneRepeatOpener.preventDefault).toHaveBeenCalledTimes(1);
    expect(keymap.state().pending).toEqual([]);
  });
});

describe("chords", () => {
  it("resolves chords inside the window, expires them past it, lists candidates, and supports shifted second keys", () => {
    const { keymap, press, ran } = setup([
      binding({ id: "top", keys: ["g g"], label: "First render" }),
      binding({ id: "tracks", keys: ["g t"], label: "Tracks" }),
      binding({ id: "tag", keys: ["g T"], label: "Tag" }),
    ]);

    const open = keydown("g");
    keymap.dispatch(open);
    expect(open.preventDefault).not.toHaveBeenCalled();
    expect(keymap.state().candidates.map((c) => c.id)).toEqual([
      "top",
      "tracks",
      "tag",
    ]);

    jest.advanceTimersByTime(CHORD_WINDOW_MS - 100);
    press("t");
    expect(ran()).toEqual(["tracks"]);

    press("g");
    jest.advanceTimersByTime(CHORD_WINDOW_MS + 100);
    expect(keymap.state().pending).toEqual([]);
    press("t");
    expect(ran()).toEqual(["tracks"]);

    press("g", "Shift", "T");
    expect(ran()).toEqual(["tracks", "tag"]);
  });

  it("handles broken prefixes, fallback single keys, and Escape cancellation", () => {
    const { keymap, press, ran } = setup([
      binding({ id: "tracks", keys: ["g t"] }),
      binding({ id: "theme", keys: ["d"] }),
      binding({ id: "close", keys: ["Escape"] }),
    ]);

    press("g", "d");
    expect(ran()).toEqual(["theme"]);

    press("g");
    const broken = keydown("q");
    keymap.dispatch(broken);
    expect(broken.preventDefault).toHaveBeenCalledTimes(1);
    expect(keymap.state().pending).toEqual([]);

    press("g", "Escape");
    expect(keymap.state().pending).toEqual([]);
    expect(ran()).toEqual(["theme"]);
    press("Escape");
    expect(ran()).toEqual(["theme", "close"]);
  });

  it("disambiguates single key vs chord sharing a prefix across timeout, non-continuation, Escape, and deeper scopes", () => {
    const bindings = () => [
      binding({ id: "go", keys: ["g"] }),
      binding({ id: "tracks", keys: ["g t"] }),
      binding({ id: "theme", keys: ["d"] }),
    ];

    const a = setup(bindings());
    a.press("g", "t");
    jest.advanceTimersByTime(CHORD_WINDOW_MS * 2);
    expect(a.ran()).toEqual(["tracks"]);

    a.press("g");
    jest.advanceTimersByTime(CHORD_WINDOW_MS);
    expect(a.ran()).toEqual(["tracks", "go"]);

    a.press("g", "d");
    expect(a.ran()).toEqual(["tracks", "go", "go", "theme"]);

    a.press("g", "Escape");
    jest.advanceTimersByTime(CHORD_WINDOW_MS * 2);
    expect(a.ran()).toEqual(["tracks", "go", "go", "theme"]);

    const scoped = setup([
      binding({ id: "tracks", keys: ["g t"] }),
      binding({ id: "group", keys: ["g"], scope: "table" }),
    ]);
    const release = scoped.keymap.pushScope("table");
    scoped.press("g");
    expect(scoped.ran()).toEqual(["group"]);
    release();

    const dropped = setup([
      binding({ id: "go", keys: ["g"], scope: "table" }),
      binding({ id: "tracks", keys: ["g t"], scope: "table" }),
    ]);
    const rel = dropped.keymap.pushScope("table");
    dropped.press("g");
    rel();
    jest.advanceTimersByTime(CHORD_WINDOW_MS);
    expect(dropped.ran()).toEqual([]);
  });
});

describe("counts", () => {
  const catalogue = () => [
    binding({ id: "yes", keys: ["y"], countable: true }),
    binding({ id: "yes.all", keys: ["shift+y"] }),
    binding({ id: "down", keys: ["j"], countable: true }),
    binding({ id: "top", keys: ["g g"] }),
    binding({ id: "pick", keys: ["g p"], countable: true }),
    binding({
      id: "seek",
      keys: ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9"],
    }),
    binding({ id: "cancel", keys: ["Escape"] }),
  ];

  it("accumulates multi-digit counts (including interior 0, excluding lone 0) for countable commands and chords", () => {
    const { keymap, press, runs } = setup(catalogue());

    press("0");
    expect(keymap.state().count).toBeNull();
    expect(runs.at(-1)).toEqual(["seek", { count: 1, combo: "0" }]);

    press("1", "0");
    expect(keymap.state().count).toBe(10);
    expect(keymap.state().candidates.map((c) => c.id)).toEqual([
      "yes",
      "down",
      "pick",
    ]);
    press("j");
    expect(runs.at(-1)).toEqual(["down", { count: 10, combo: "j" }]);
    expect(keymap.state().count).toBeNull();

    press("3", "g", "p");
    expect(runs.at(-1)).toEqual(["pick", { count: 3, combo: "g p" }]);

    press("3", "Y");
    expect(runs.at(-1)).toEqual(["yes.all", { count: 1, combo: "shift+y" }]);

    press("3", "g", "g");
    expect(runs.at(-1)).toEqual(["top", { count: 1, combo: "g g" }]);
  });

  it("handles yielding digits, Escape/timeout/broken-key cancellation, and no-countable pass-through", () => {
    const yielding = catalogue().map((entry) =>
      entry.id === "seek" ? { ...entry, yieldsToCount: true } : entry
    );
    const y = setup(yielding);
    y.press("5");
    expect(y.runs).toEqual([]);
    y.press("j");
    expect(y.runs).toEqual([["down", { count: 5, combo: "j" }]]);

    const loneYield = setup([
      binding({ id: "seek", keys: ["5"], yieldsToCount: true }),
    ]);
    loneYield.press("5");
    expect(loneYield.runs).toEqual([["seek", { count: 1, combo: "5" }]]);

    const c = setup(catalogue());
    c.press("4", "Escape");
    expect(c.keymap.state().count).toBeNull();
    expect(c.ran()).not.toContain("cancel");

    c.press("5");
    jest.advanceTimersByTime(CHORD_WINDOW_MS);
    expect(c.keymap.state().count).toBeNull();

    c.press("3");
    const bad = keydown("q");
    c.keymap.dispatch(bad);
    expect(bad.preventDefault).toHaveBeenCalledTimes(1);
    expect(c.keymap.state().count).toBeNull();

    const noCount = setup([binding({ id: "mute", keys: ["m"] })]);
    const digit = keydown("5");
    noCount.keymap.dispatch(digit);
    expect(digit.preventDefault).not.toHaveBeenCalled();
  });
});

describe("scopes, modals, alsoIn, and candidates", () => {
  it("resolves nested/ref-counted scopes, idempotent release, and when predicates", () => {
    let selected = false;
    const { keymap, press, ran } = setup([
      binding({ id: "close", keys: ["Escape", "q"], label: "Close" }),
      binding({
        id: "clear",
        keys: ["Escape"],
        scope: "table",
        label: "Clear",
        when: () => selected,
      }),
    ]);

    const outer = keymap.pushScope("table");
    const inner = keymap.pushScope("table");
    inner();
    inner();
    expect(keymap.state().scope).toEqual(["global", "table"]);

    press("Escape");
    expect(ran()).toEqual(["close"]);

    selected = true;
    expect(keymap.state().candidates).toEqual([
      { id: "close", keys: ["q"], label: "Close" },
      { id: "clear", keys: ["Escape"], label: "Clear" },
    ]);
    press("Escape");
    expect(ran()).toEqual(["close", "clear"]);

    outer();
    press("Escape");
    expect(ran()).toEqual(["close", "clear", "close"]);
  });

  it("isolates modal scopes with stacking and lets alsoIn answer only above the modal", () => {
    const { keymap, press, ran } = setup([
      binding({ id: "mute", keys: ["m"], alsoIn: ["sheet-body"] }),
      binding({ id: "hear", keys: ["h m"], alsoIn: ["sheet-body"] }),
      binding({ id: "plain", keys: ["p"] }),
      binding({ id: "confirm", keys: ["mod+Enter"], scope: "dialog" }),
    ]);

    keymap.pushScope("sheet-body");
    const outer = keymap.pushScope("dialog", { modal: true });
    press("m", "p");
    expect(ran()).toEqual([]);
    expect(keymap.state().candidates.map((c) => c.id)).toEqual(["confirm"]);

    const inner = keymap.pushScope("dialog", { modal: true });
    inner();
    keymap.dispatch(keydown("Enter", { meta: true }));
    expect(ran()).toEqual(["confirm"]);

    keymap.pushScope("sheet-body");
    press("m", "h", "m", "p");
    expect(ran()).toEqual(["confirm", "mute", "hear"]);

    keymap.popScope("sheet-body");
    outer();
    press("p");
    expect(ran()).toEqual(["confirm", "mute", "hear", "plain"]);
  });
});

describe("overrides, conflicts, state, and formatCombo", () => {
  it("applies overrides, canonicalizes/filters invalid combos, and reports same-scope conflicts", () => {
    const { keymap, press, ran } = setup(
      [
        binding({ id: "down", keys: ["j", "ArrowDown"] }),
        binding({ id: "up", keys: ["k"] }),
      ],
      { overrides: { down: ["down"], gone: ["x"], up: ["shift+1", "K"] } }
    );
    expect(keymap.bindings().find((b) => b.id === "down")?.keys).toEqual([
      "ArrowDown",
    ]);
    expect(keymap.bindings().find((b) => b.id === "up")?.keys).toEqual([
      "shift+k",
    ]);

    keymap.setOverrides({ up: [] });
    press("k");
    expect(ran()).toEqual([]);

    keymap.setOverrides({ up: ["ArrowDown"] });
    press("ArrowDown");
    expect(ran()).toEqual(["up"]);
    expect(keymap.state().conflicts).toEqual([
      { scope: "global", combo: "ArrowDown", ids: ["down", "up"] },
    ]);

    const alsoInConflict = setup([
      binding({ id: "mute", keys: ["m"], alsoIn: ["sheet-body"] }),
      binding({ id: "mark", keys: ["m"], scope: "sheet-body" }),
    ]);
    expect(alsoInConflict.keymap.state().conflicts).toEqual([
      { scope: "sheet-body", combo: "m", ids: ["mute", "mark"] },
    ]);
  });

  it("maintains referentially stable state snapshots, notifies subscribers, and clears pending state on reset", () => {
    const { keymap, press, ran } = setup([
      binding({ id: "go", keys: ["g"] }),
      binding({ id: "top", keys: ["g g"], countable: true }),
    ]);
    const listener = mock();
    const unsub = keymap.subscribe(listener);

    const s0 = keymap.state();
    expect(keymap.state()).toBe(s0);

    press("3", "g");
    expect(listener).toHaveBeenCalled();
    expect(keymap.state()).not.toBe(s0);

    keymap.reset();
    jest.advanceTimersByTime(CHORD_WINDOW_MS * 2);
    expect(keymap.state()).toMatchObject({ pending: [], count: null });
    expect(ran()).toEqual([]);

    listener.mockClear();
    unsub();
    press("g");
    expect(listener).not.toHaveBeenCalled();
  });

  it("formats combos with platform-appropriate modifiers and symbols", () => {
    expect(formatCombo("shift+j", true)).toBe("J");
    expect(formatCombo("g g", true)).toBe("gg");
    expect(formatCombo("ArrowDown", true)).toBe("↓");
    expect(formatCombo("Enter", true)).toBe("↵");
    expect(formatCombo("Escape", true)).toBe("esc");
    expect(formatCombo("mod+z", true)).toBe("⌘Z");
    expect(formatCombo("mod+z", false)).toBe("Ctrl+Z");
    expect(formatCombo("mod+shift+z", true)).toBe("⇧⌘Z");
    expect(formatCombo("mod+shift+z", false)).toBe("Ctrl+Shift+Z");
    expect(formatCombo("shift+ArrowRight", true)).toBe("⇧→");
    expect(formatCombo("alt+k", false)).toBe("Alt+K");
  });

  it("formats aria-keyshortcuts strings per platform and omits chords or empty lists", () => {
    expect(formatAriaKeyShortcuts([], false)).toBeUndefined();
    expect(formatAriaKeyShortcuts(["g g"], false)).toBeUndefined();
    expect(formatAriaKeyShortcuts(["b"], false)).toBe("b");
    expect(formatAriaKeyShortcuts(["alt+b"], false)).toBe("Alt+B");
    expect(formatAriaKeyShortcuts(["alt+b"], true)).toBe("Alt+B");
    expect(formatAriaKeyShortcuts(["mod+b"], false)).toBe("Control+B");
    expect(formatAriaKeyShortcuts(["mod+b"], true)).toBe("Meta+B");
    expect(formatAriaKeyShortcuts(["mod+shift+b"], false)).toBe(
      "Control+Shift+B"
    );
    expect(formatAriaKeyShortcuts(["space", "+"], false)).toBe("Space Plus");
  });

  it("bounds digit count length and clears pending chords/counts when pushScope enters a new scope", () => {
    const { keymap, press } = setup([
      binding({ id: "down", keys: ["j"], countable: true }),
      binding({ id: "top", keys: ["g g"] }),
    ]);

    press("1", "2", "3", "4", "5", "6", "7", "8");
    expect(keymap.state().count).toBe(1234);

    press("g");
    expect(keymap.state().pending).toEqual(["g"]);

    const release = keymap.pushScope("modal", { modal: true });
    expect(keymap.state().pending).toEqual([]);
    expect(keymap.state().count).toBeNull();
    release();
  });
});
