import { escapeHtml, renderDialog } from "./shared.js";

export interface ErrorDialogData {
  title: string;
  heading: string;
  message: string;
  detail?: string;
}

export function buildErrorDialog(data: ErrorDialogData): string {
  return renderDialog({
    title: data.title,
    initialData: data,
    body: `
      <div class="head">
        <h1>${escapeHtml(data.heading)}</h1>
        ${data.detail ? `<div class="sub">${escapeHtml(data.detail)}</div>` : ""}
      </div>
      <p class="status-line problem" role="alert">${escapeHtml(data.message)}</p>
    `,
    actions: `
      <button id="close" class="primary">Close</button>
    `,
    script: `
      const closeBtn = document.getElementById("close");
      if (closeBtn) {
        closeBtn.focus();
        closeBtn.addEventListener("click", () => closeWithResult({ action: "close" }));
      }
    `,
  });
}
