import { escapeHtml, formatModShortcut, renderDialog } from "./shared.js";

export interface NoteDialogData {
  setName: string;
  trackNames: string[];
  barRange: string;
  timeRange: string;
  positionMs: number;
  canPostToProjammr: boolean;
  projammrTargetLabel: string | null;
  projammrReason: string | null;
  ditRunning?: boolean;
  platform?: NodeJS.Platform;
}

export type NoteDialogResult =
  | { action: "cancel" }
  | { action: "open-panel" }
  | {
      action: "submit";
      content: string;
      addCuePoint: boolean;
      postToProjammr: boolean;
    };

function formatCueStartBar(barRange: string): string {
  const start = barRange.split("–")[0] ?? barRange;
  return start.replace(/^Bars\b/, "Bar");
}

export function buildNoteDialog(data: NoteDialogData): string {
  const tracksLabel =
    data.trackNames.length > 0 ? data.trackNames.join(", ") : "Arrangement";
  const cueBar = formatCueStartBar(data.barRange);
  const saveShortcut = formatModShortcut("Enter", data.platform);
  const ditRunning = data.ditRunning ?? data.canPostToProjammr;

  return renderDialog({
    title: `Note · ${data.barRange}`,
    initialData: data,
    body: `
      <div class="head">
        <h1>${escapeHtml(data.setName)}</h1>
        <div class="sub">${escapeHtml(tracksLabel)} · ${escapeHtml(data.barRange)} · ${escapeHtml(data.timeRange)}</div>
      </div>
      <div class="field">
        <label class="section-label" for="content">Note</label>
        <textarea id="content" rows="3" placeholder="e.g. Bring snare up 1 dB on the chorus pickup"></textarea>
      </div>
      <div class="checks">
        <label class="check">
          <input id="addCuePoint" type="checkbox" checked />
          <span>Add Live cue point at ${escapeHtml(cueBar)}</span>
        </label>
        ${
          data.canPostToProjammr
            ? `
          <label class="check">
            <input id="postToProjammr" type="checkbox" checked />
            <span>Post to Projammr (${escapeHtml(data.projammrTargetLabel ?? "session")})</span>
          </label>
        `
            : `<p class="status-line">${escapeHtml(data.projammrReason ?? "Projammr isn\u2019t connected.")}</p>`
        }
      </div>
    `,
    actions: `
      <button id="openPanel" class="ghost actions-left" ${ditRunning ? "" : "disabled"}>Open dit panel ↗</button>
      <button id="cancel" class="ghost">Cancel</button>
      <button id="submit" class="primary" disabled>Save <span class="kbd">${escapeHtml(saveShortcut)}</span></button>
    `,
    script: `
      const textarea = document.getElementById("content");
      const addCuePoint = document.getElementById("addCuePoint");
      const postToProjammr = document.getElementById("postToProjammr");
      const submit = document.getElementById("submit");
      const openPanel = document.getElementById("openPanel");
      textarea.focus();
      function syncSubmitState() {
        const hasDestination = Boolean(addCuePoint.checked) || Boolean(postToProjammr && postToProjammr.checked);
        const hasContent = textarea.value.trim().length > 0;
        submit.disabled = !hasDestination || !hasContent;
      }
      textarea.addEventListener("input", syncSubmitState);
      addCuePoint.addEventListener("change", syncSubmitState);
      if (postToProjammr) postToProjammr.addEventListener("change", syncSubmitState);
      syncSubmitState();
      function doSubmit() {
        if (submit.disabled) return;
        const content = textarea.value.trim();
        if (!content) {
          textarea.focus();
          return;
        }
        closeWithResult({
          action: "submit",
          content,
          addCuePoint: Boolean(addCuePoint.checked),
          postToProjammr: Boolean(postToProjammr && postToProjammr.checked),
        });
      }
      submit.addEventListener("click", doSubmit);
      document.getElementById("cancel").addEventListener("click", () => closeWithResult({ action: "cancel" }));
      if (openPanel) {
        openPanel.addEventListener("click", () => {
          if (!openPanel.disabled) closeWithResult({ action: "open-panel" });
        });
      }
      textarea.addEventListener("keydown", (event) => {
        if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
          event.preventDefault();
          doSubmit();
        }
      });
    `,
  });
}
