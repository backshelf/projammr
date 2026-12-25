/** Long enough for the page being opened to load; then the field is given up. */
const HOLD_MS = 5_000;

/**
 * Keeps a phone's soft keyboard up across a navigation. iOS raises it only for
 * a focus made inside the tap itself, and a page that opens an editor takes
 * focus after the tap has ended, so the tap focuses a stand-in field and the
 * keyboard stays when the editor takes over. Does nothing under a cursor.
 */
export function holdKeyboard(): void {
  if (!window.matchMedia("(pointer: coarse)").matches) return;
  const field = document.createElement("input");
  field.setAttribute("aria-hidden", "true");
  field.tabIndex = -1;
  // 16px or iOS zooms the page to the field.
  field.style.cssText =
    "position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;font-size:16px";
  document.body.appendChild(field);
  field.focus({ preventScroll: true });
  const drop = () => {
    clearTimeout(timer);
    field.remove();
  };
  const timer = setTimeout(drop, HOLD_MS);
  field.addEventListener("blur", drop, { once: true });
}
