import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as vm from "node:vm";

import { buildCommitDialog } from "./commit.js";
import { buildNoteDialog } from "./note.js";
import { buildSyncCommentsDialog } from "./sync-comments.js";

interface FakeElement {
  id: string;
  value: string;
  checked: boolean;
  disabled: boolean;
  focused: boolean;
  selected: boolean;
  textContent: string;
  listeners: Map<string, Array<(event: FakeEvent) => void>>;
  addEventListener(type: string, fn: (event: FakeEvent) => void): void;
  dispatch(type: string, event?: Partial<FakeEvent>): FakeEvent;
  focus(): void;
  select(): void;
}

interface FakeEvent {
  key?: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  defaultPrevented: boolean;
  preventDefault(): void;
}

function makeElement(
  id: string,
  init: { value?: string; checked?: boolean; disabled?: boolean } = {}
): FakeElement {
  const el: FakeElement = {
    id,
    value: init.value ?? "",
    checked: init.checked ?? false,
    disabled: init.disabled ?? false,
    focused: false,
    selected: false,
    textContent: "",
    listeners: new Map(),
    addEventListener(type, fn) {
      const list = this.listeners.get(type) ?? [];
      list.push(fn);
      this.listeners.set(type, list);
    },
    dispatch(type, partial = {}) {
      const event: FakeEvent = {
        ...partial,
        defaultPrevented: false,
        preventDefault() {
          this.defaultPrevented = true;
        },
      };
      for (const fn of this.listeners.get(type) ?? []) {
        fn(event);
      }
      return event;
    },
    focus() {
      this.focused = true;
    },
    select() {
      this.selected = true;
    },
  };
  return el;
}

function runDialogScripts(
  html: string,
  elements: Record<string, FakeElement>
): {
  posted: Array<{ method: string; params: string[] }>;
  document: FakeElement;
} {
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(
    (m) => m[1] ?? ""
  );
  assert.ok(scripts.length >= 2, "expected shared + dialog inline scripts");

  const posted: Array<{ method: string; params: string[] }> = [];
  const doc = makeElement("document");
  const documentApi = {
    getElementById: (id: string) => elements[id] ?? null,
    querySelectorAll: () => [],
    addEventListener: doc.addEventListener.bind(doc),
  };
  const windowApi: Record<string, unknown> = {
    chrome: {
      webview: {
        postMessage(payload: { method: string; params: string[] }) {
          posted.push(payload);
        },
      },
    },
  };
  const context = vm.createContext({
    window: windowApi,
    document: documentApi,
  });
  for (const code of scripts) {
    vm.runInContext(code, context);
  }
  return { posted, document: doc };
}

describe("Ableton dialog styles and accessibility (UI-27)", () => {
  const html = buildNoteDialog({
    setName: "Canopy",
    trackNames: ["Bass"],
    barRange: "Bars 5.1–9.1",
    timeRange: "0:08–0:16",
    positionMs: 8000,
    canPostToProjammr: true,
    projammrTargetLabel: "Canopy · v2",
    projammrReason: null,
  });

  it("syncs --ink-faint WCAG AA contrast tokens to foundation.css (0.52 light / 0.58 dark)", () => {
    assert.match(html, /--ink-faint:\s*oklch\(0\.52 0 0\)/);
    assert.match(html, /--ink-faint:\s*oklch\(0\.58 0 0\)/);
    assert.doesNotMatch(html, /oklch\(0\.63 0 0\)/);
    assert.doesNotMatch(html, /oklch\(0\.48 0 0\)/);
  });

  it("defines :focus-visible rings and prefers-reduced-motion rules", () => {
    assert.match(html, /:focus-visible\s*\{/);
    assert.match(html, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  });

  it("uses IBM Plex Sans / IBM Plex Mono instead of retired Spline Sans Mono", () => {
    assert.match(html, /IBM Plex Sans/);
    assert.match(html, /IBM Plex Mono/);
    assert.doesNotMatch(html, /Spline Sans Mono/);
  });

  it("scrolls dialog content above a pinned .actions footer and disables textarea resize", () => {
    assert.match(html, /\.dialog-body\s*\{[^}]*overflow-y:\s*auto/);
    assert.match(html, /\.dialog-body\s*\{[^}]*min-height:\s*0/);
    assert.match(html, /\.actions\s*\{[^}]*flex-shrink:\s*0/);
    assert.match(html, /textarea\s*\{[^}]*resize:\s*none/);
    assert.doesNotMatch(html, /resize:\s*vertical/);
  });
});

describe("Ableton dialog behavior (UI-26)", () => {
  it("formats singular start bar ('Bar 5.1') for range selections in Note dialog", () => {
    const rangeHtml = buildNoteDialog({
      setName: "Canopy",
      trackNames: ["Drums"],
      barRange: "Bars 5.1–9.1",
      timeRange: "0:08–0:16",
      positionMs: 8000,
      canPostToProjammr: true,
      projammrTargetLabel: "Canopy · v1",
      projammrReason: null,
    });
    assert.match(rangeHtml, /Add Live cue point at Bar 5\.1</);
    assert.doesNotMatch(rangeHtml, /Add Live cue point at Bars 5\.1/);

    const singleHtml = buildNoteDialog({
      setName: "Canopy",
      trackNames: [],
      barRange: "Bar 3.1",
      timeRange: "0:04",
      positionMs: 4000,
      canPostToProjammr: false,
      projammrTargetLabel: null,
      projammrReason: "Not signed in",
    });
    assert.match(singleHtml, /Add Live cue point at Bar 3\.1</);
  });

  it("disables Save on empty/whitespace notes and enforces one-shot closeWithResult", () => {
    const html = buildNoteDialog({
      setName: "Canopy",
      trackNames: ["Bass"],
      barRange: "Bars 5.1–9.1",
      timeRange: "0:08–0:16",
      positionMs: 8000,
      canPostToProjammr: true,
      projammrTargetLabel: "Canopy · v2",
      projammrReason: null,
    });
    const content = makeElement("content", { value: "" });
    const addCuePoint = makeElement("addCuePoint", { checked: true });
    const postToProjammr = makeElement("postToProjammr", { checked: true });
    const submit = makeElement("submit");
    const cancel = makeElement("cancel");

    const { posted, document } = runDialogScripts(html, {
      content,
      addCuePoint,
      postToProjammr,
      submit,
      cancel,
    });

    // Blank initially: Save is disabled and click/shortcut cannot submit.
    assert.equal(submit.disabled, true);
    submit.dispatch("click");
    content.dispatch("keydown", { key: "Enter", metaKey: true });
    assert.equal(posted.length, 0);

    // Whitespace-only keeps Save disabled.
    content.value = "   \n\t  ";
    content.dispatch("input");
    assert.equal(submit.disabled, true);

    // Real text enables Save.
    content.value = "Tighten snare tail";
    content.dispatch("input");
    assert.equal(submit.disabled, false);

    // Double-click Save + Escape only posts close_and_send once.
    submit.dispatch("click");
    submit.dispatch("click");
    document.dispatch("keydown", { key: "Escape" });
    assert.equal(posted.length, 1);
    assert.deepEqual(JSON.parse(posted[0]!.params[0]!), {
      action: "submit",
      content: "Tighten snare tail",
      addCuePoint: true,
      postToProjammr: true,
    });
  });

  it("enforces one-shot closeWithResult in Commit and Sync Comments dialogs", () => {
    const commitHtml = buildCommitDialog({
      setName: "Canopy",
      branch: "main",
      savesSinceCommit: 2,
      workingChanged: true,
      firstCommit: false,
      suggestedMessage: "+EQ Eight on Bass",
      error: null,
      ditRunning: true,
    });
    const message = makeElement("message", { value: "+EQ Eight on Bass" });
    const noPush = makeElement("noPush", { checked: false });
    const submit = makeElement("submit");
    const cancel = makeElement("cancel");
    const openPanel = makeElement("openPanel");

    const { posted, document } = runDialogScripts(commitHtml, {
      message,
      noPush,
      submit,
      cancel,
      openPanel,
    });
    submit.dispatch("click");
    submit.dispatch("click");
    document.dispatch("keydown", { key: "Escape" });
    assert.equal(posted.length, 1);
    assert.deepEqual(JSON.parse(posted[0]!.params[0]!), {
      action: "commit",
      message: "+EQ Eight on Bass",
      noPush: false,
    });

    const syncHtml = buildSyncCommentsDialog({
      setName: "Canopy",
      targetLabel: "Canopy · v2",
      tempo: 120,
      items: [],
      error: null,
    });
    const syncCancel = makeElement("cancel");
    const syncRun = runDialogScripts(syncHtml, { cancel: syncCancel });
    syncCancel.dispatch("click");
    syncCancel.dispatch("click");
    assert.equal(syncRun.posted.length, 1);
  });
});
